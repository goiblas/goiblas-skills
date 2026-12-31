// What the Cola tab of the side panel shows. Pure: a batch and its models in, lines out.
//
// Each line is [style, text] or [style, text, url], as hooks/panel.js draws them. A text can start
// with a mark or with two spaces, to go under the one before.

import { isFixing, suiteNeedsUser } from "./queue.mjs";

const STALLED_MS = 5 * 60_000; // the queue saves the batch every minute
const RELEVANT = 0.1; // share of the tokens written from which a model is named

export const STOPS = {
  user: "la has parado tú",
  failures: "han fallado dos tareas seguidas",
  "usage-limit": "se ha llegado al límite de uso",
  time: "lleva más de 24 horas",
};

const SUITES = {
  waiting: "al final de la cola",
  running: "en marcha",
  pass: "en verde",
  fail: "con fallos",
  blocked: "no se ha podido pasar",
  cut: "se ha cortado",
};

export function suiteText(batch) {
  const { suite } = batch;
  if (suite.state === "running" && suite.recheck) return "repitiendo lo que falló";
  if (suite.state !== "fail") return SUITES[suite.state];
  if (isFixing(batch)) return `${SUITES.fail}, arreglándolos`;
  return suiteNeedsUser(suite) ? SUITES.fail : `${SUITES.fail}, ya en tareas`;
}

/** The unfinished queue of a project or, without one, the last it had. `cwd` is its main folder. */
export function queueOf(batches, cwd) {
  const mine = batches.filter((batch) => batch.cwd === cwd).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return mine.find((batch) => !batch.finishedAt) ?? mine[0] ?? null;
}

/** The queue of the project first, then the ones going in others. With none of those, the last of all. */
export function queuesToShow(batches, cwd) {
  const sorted = batches.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
  const mine = queueOf(sorted, cwd);
  const shown = [...(mine ? [mine] : []), ...sorted.filter((batch) => batch !== mine && !batch.finishedAt)];
  return shown.length > 0 ? shown : sorted.slice(0, 1);
}

function durationText(ms) {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  return [hours > 0 && `${hours} h`, minutes % 60 > 0 && `${minutes % 60} min`].filter(Boolean).join(" ");
}

const dateText = (iso) => {
  const pad = (value) => String(value).padStart(2, "0");
  const date = new Date(iso);
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

/** "claude-opus-5-6" is "Opus 5.6", and "gpt-5.5" is "GPT 5.5". */
function modelText(id) {
  const [name, ...version] = id.replace(/^claude-|\[.*\]$|-\d{8}$/g, "").split("-");
  return [name === "gpt" ? "GPT" : name[0].toUpperCase() + name.slice(1), version.join(".")].filter(Boolean).join(" ");
}

function modelsText(models) {
  const list = Object.entries(models ?? {});
  const total = list.reduce((sum, [, output]) => sum + output, 0);
  return list
    .filter(([, output]) => output > 0 && output >= total * RELEVANT)
    .sort(([, a], [, b]) => b - a)
    .map(([id]) => modelText(id))
    .join(" + ");
}

/** `models` goes from the session of a task to the tokens written by each model. `savedAt` is when the queue last gave signs of life. */
export function queueView(batch, { models = {}, savedAt, now }) {
  const isDone = (task) => ["merged", "closed", "skipped"].includes(task.state);
  const lines = [];

  if (batch.finishedAt) lines.push(["dim", `Terminada el ${dateText(batch.finishedAt)}`]);
  else if (now - savedAt > STALLED_MS) lines.push(["alert", `Sin moverse desde el ${dateText(savedAt)}`], ["item", "Mira el espacio «Cola» en Herdr"]);
  else lines.push(["dim", `En marcha desde el ${dateText(batch.createdAt)} · ${batch.parallel} a la vez`]);
  if (batch.stopped) lines.push(["doubt", `No empieza más: ${STOPS[batch.stopped]}`]);
  if (batch.suite) lines.push([suiteNeedsUser(batch.suite) ? "alert" : "dim", `Suite completa: ${suiteText(batch)}`]);

  const lineOf = (task) => {
    // Without the time it waited for the user, and up to now if it is still going.
    const end = task.state === "running" ? now : Date.parse(task.settledAt);
    const took = task.launchedAt ? durationText(end - Date.parse(task.launchedAt) - (task.idleMs ?? 0)) : "";
    const facts = [task.pr && `PR #${task.pr}`, took, modelsText(models[task.session])].filter(Boolean).join(" · ");
    const pending = task.state === "queued" ? task.after.filter((issue) => !isDone(batch.tasks.find((other) => other.issue === issue))) : [];
    return [
      ["item", `• #${task.issue} ${task.title}`],
      ...(task.reason ? [["dim", `  ${task.reason}`]] : []),
      ...(pending.length > 0 ? [["dim", `  Tras ${pending.map((issue) => `#${issue}`).join(", ")}`]] : []),
      ...(facts ? [task.pr ? ["link", `  ${facts}`, `https://github.com/${batch.repo}/pull/${task.pr}`] : ["dim", `  ${facts}`]] : []),
    ];
  };
  const section = (title, states, style = "head") => {
    const tasks = batch.tasks.filter((task) => states.includes(task.state));
    // The last to change goes first. What has not started keeps the order of the queue.
    if (!states.includes("queued")) tasks.sort((a, b) => (b.settledAt ?? "").localeCompare(a.settledAt ?? ""));
    if (tasks.length > 0) lines.push(["blank", " "], [style, `${title} (${tasks.length})`], ...tasks.flatMap(lineOf));
  };
  section("Te necesitan", ["waiting", "failed"], "alert");
  section("En marcha", ["running"]);
  section("Fusionadas", ["merged"]);
  section("Cerradas sin fusionar", ["closed", "skipped"]);
  section("Pendientes", ["queued"]);

  return { label: `Cola ${batch.tasks.filter(isDone).length}/${batch.tasks.length}`, lines };
}
