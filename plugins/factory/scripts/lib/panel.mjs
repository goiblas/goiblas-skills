// What the side panel shows for each session. Written here, drawn by hooks/panel.js.
//
// One small file per session in the data folder, apart from the events: unlike them, it holds
// text. It never leaves this machine, and it is deleted after 30 days without changes.

import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { dataDir } from "./paths.mjs";
import { parseShot } from "./shots.mjs";

const KEEP_MS = 30 * 86_400_000;
const LIMITS = { needs: 5, plan: 12, decisions: 12, missing: 6, extra: 6, links: 8, shots: 12 };
const MAX_PLAN_TEXT = 20_000;
export const PANEL_KEYS = ["title", "planText", "step", "round", "maxRounds", "at", "worktree", "local", "runnable", "last", ...Object.keys(LIMITS)];

const INTERRUPTIONS = {
  "rate-limit": "Parada: límite de uso",
  "server-error": "Parada: error del servidor",
  "max-output": "Parada: respuesta demasiado larga",
  account: "Parada: hay que revisar la cuenta de Claude",
  denied: "Un permiso denegado",
  permission: "Espera un permiso",
};

const clean = (value, max = 240) => {
  const text = String(value).replace(/[\p{Cc}\p{Cs}]+/gu, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

/** Keeps the lines, because it is Markdown. */
const cleanMarkdown = (value) =>
  String(value).replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]+|\p{Cs}+/gu, " ").trim().slice(0, MAX_PLAN_TEXT);

const now = () => {
  const pad = (value) => String(value).padStart(2, "0");
  const date = new Date();
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

function panelPath(session) {
  if (!/^[\w-]+$/.test(session ?? "")) throw new Error("session is not valid");
  return join(dataDir(), "panels", `${session}.json`);
}

export function readPanel(session) {
  try {
    return JSON.parse(readFileSync(panelPath(session), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return null;
    throw error;
  }
}

function writePanel(session, state) {
  const path = panelPath(session);
  const dir = join(dataDir(), "panels");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // The panel reads this file at any moment: it has to find it whole.
  const draft = `${path}.${process.pid}.tmp`;
  writeFileSync(draft, JSON.stringify(state), { mode: 0o600 });
  renameSync(draft, path);
  for (const name of readdirSync(dir)) {
    try {
      if (Date.now() - statSync(join(dir, name)).mtimeMs > KEEP_MS) rmSync(join(dir, name));
    } catch {
      // another session got there first
    }
  }
}

/** Checks what a skill sends and leaves it ready to be drawn. */
export function parsePatch(input) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw new Error("the panel data must be a JSON object");
  const patch = {};
  for (const [key, value] of Object.entries(input)) {
    if (!PANEL_KEYS.includes(key)) throw new Error(`Unknown key "${key}". Known: ${PANEL_KEYS.join(", ")}`);
    if (key in LIMITS) {
      if (!Array.isArray(value)) throw new Error(`${key} must be a list`);
      patch[key] = value.slice(0, LIMITS[key]).map((item) => parseItem(key, item));
    } else if (["round", "maxRounds", "at"].includes(key)) {
      if (!Number.isInteger(value) || value < 0) throw new Error(`${key} must be a whole number`);
      patch[key] = value;
    } else if (key === "local") {
      // Whoever sends it has just started the app. Empty takes it away.
      if (value !== "" && !(/^https?:\/\//.test(value) && URL.canParse(value))) throw new Error("local must be an http url, or empty");
      Object.assign(patch, { local: value, isLocalUp: value !== "" });
    } else if (key === "runnable") {
      if (typeof value !== "boolean") throw new Error("runnable must be true or false");
      patch[key] = value;
    } else if (key === "planText") patch[key] = cleanMarkdown(value);
    else patch[key] = key === "last" ? { text: clean(value), at: now() } : clean(value);
  }
  return patch;
}

function parseItem(key, item) {
  if (key === "decisions") {
    if (typeof item?.text !== "string") throw new Error("a decision needs text");
    return { text: clean(item.text), doubtful: Boolean(item.doubtful) };
  }
  if (key === "links") {
    if (typeof item?.label !== "string" || !/^https?:\/\//.test(item?.url ?? "")) throw new Error("a link needs a label and an http url");
    return { label: clean(item.label, 60), url: item.url };
  }
  if (key === "shots") {
    const shot = parseShot(item);
    return { ...shot, label: clean(shot.label, 60) };
  }
  if (typeof item !== "string") throw new Error(`${key} must be a list of texts`);
  return clean(item);
}

function mergeLinks(before = [], added = []) {
  const labels = added.map((link) => link.label);
  return [...before.filter((link) => !labels.includes(link.label)), ...added];
}

/** Applies what a skill sends. Links are added by label. The other lists are replaced. */
export function updatePanel(session, input) {
  const before = readPanel(session) ?? {};
  const patch = parsePatch(input);
  const next = { ...before, ...patch, links: mergeLinks(before.links, patch.links) };
  if (patch.plan && patch.at === undefined) next.at = 1; // a new plan starts at its first step
  if (patch.plan && !patch.step && before.step === "planificando") next.step = "construyendo";
  writePanel(session, next);
}

/** For what the scripts find out by themselves. */
export const patchPanel = (session, patch) => writePanel(session, { ...readPanel(session), ...patch });

const OUTCOMES = { merge: "Todo bien: se fusiona", confirm: "Necesita que confirmes", "human-review": "Necesita que lo mires" };

/** What an event changes in the panel, or null. Whatever can be known from here is not left to the skills. */
function changes(type, data, row, before) {
  const last = (text) => ({ text, at: now() });
  const issue = row.project && row.task ? [{ label: `Issue #${row.task}`, url: `https://github.com/${row.project}/issues/${row.task}` }] : [];
  const pull = row.project && data.pr ? [{ label: `PR #${data.pr}`, url: `https://github.com/${row.project}/pull/${data.pr}` }] : [];
  const noTryLinks = { pr: null, local: "", isLocalUp: false, runnable: false, previews: [] };
  const start = (phase, step) => ({ project: row.project, task: row.task, pr: data.pr ?? null, phase, step, round: 0, done: false, needs: [], last: last("Empieza"), links: [...issue, ...pull] });

  switch (type) {
    case "implement.started":
      return { reset: true, ...start("Implementando", "preparando") };
    case "implement.routed":
      return { step: "planificando", last: last(`Camino ${{ quick: "rápido", normal: "normal", deep: "profundo" }[row.route] ?? "elegido"}`) };
    case "implement.finished":
      return { step: "terminada", at: Number.MAX_SAFE_INTEGER, last: last(data.stop === "clean" && !data.missing ? "Comprobada: cumple la tarea" : "Acaba con cosas pendientes") };
    case "implement.corrected":
      return { step: "aplicando tus cambios", needs: [], last: last("Has pedido cambios") };
    case "review.started": {
      // The review usually follows the implementation in the same session: its plan and decisions still help.
      const same = before.phase === "Implementando" && before.project === row.project && (before.task ?? null) === row.task;
      return { reset: !same, ...start("Revisando la PR", "buscando fallos"), maxRounds: 10, ...(same && { at: Number.MAX_SAFE_INTEGER }) };
    }
    case "review.round":
      return { step: "arreglando y comprobando", round: data.round, needs: [], last: last(`Ronda ${data.round}: ${data.fixed ?? 0} arreglados, ${data.stillOpen ?? 0} abiertos`) };
    case "review.decided":
      // By now each one is solved or is among what it needs from the user. A dry run solves nothing.
      return { ...(!data.dryRun && { missing: [], extra: [] }), step: data.outcome === "merge" ? "fusionando" : "esperándote", ...(data.dryRun && { step: "terminada, sin tocar la PR", done: true }), last: last(OUTCOMES[data.outcome] ?? "Decisión tomada"), links: pull };
    case "review.corrected":
      return { step: "aplicando tu respuesta", needs: [], last: last("Has contestado") };
    case "review.merged":
      return { ...noTryLinks, step: "fusionada, limpiando", needs: [], last: last("PR fusionada") };
    case "review.closed":
      return { ...noTryLinks, step: "cerrada", needs: [], done: true, last: last("Todo limpio") };
    case "review.failed":
      return { last: last("La revisión ha fallado: míralo en el chat") };
    case "task.created":
      return ["review", "followup"].includes(data.source) ? { last: last("Creada una tarea con un bug") } : null;
    case "followup.started":
      return { reset: true, ...start("Mirando el despliegue", "comprobando") };
    case "followup.finished":
      return {
        step: "terminada",
        done: true,
        needs: data.outcome === "ok" ? [] : ["Lee el resultado en el chat"],
        last: last({ ok: "Todo bien", problem: "Hay un problema" }[data.outcome] ?? "No se ha podido saber"),
      };
    case "audit.started":
      return { reset: true, ...start("Revisando el producto", "usando la app") };
    case "audit.finished":
      return { step: "terminada", done: true, needs: [], last: last(`${data.accepted ?? 0} problemas pasan a tareas`) };
    case "run.interrupted":
      return { last: last(INTERRUPTIONS[data.cause] ?? "Parada") };
    default:
      return null;
  }
}

/** Never throws: the panel is a convenience and must not cost an event. */
export function panelFromEvent({ session, type, data, row }) {
  try {
    const before = readPanel(session);
    // Only the start of a phase opens a panel. The rest update the one there is.
    if (!before && !["implement.started", "review.started", "followup.started", "audit.started"].includes(type)) return;
    const change = changes(type, data, row, before ?? {});
    if (!change) return;
    const { reset, links, ...rest } = change;
    const base = reset ? {} : (before ?? {});
    writePanel(session, { ...base, ...rest, links: mergeLinks(base.links, links) });
  } catch {
    // see above
  }
}
