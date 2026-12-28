// What a session has spent since a given moment: tokens per model, subagents included, time
// waiting for the user, and one summary per subagent.
//
// Read from Claude Code's transcripts, whose format is internal and can change in any release.
// What cannot be read is null, never zero: "unknown" must not look like "free".

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir, uptime } from "node:os";
import { basename, join } from "node:path";

const ASKS_THE_USER = ["AskUserQuestion", "ExitPlanMode"];

function transcriptFiles(session) {
  const projects = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects");
  if (!existsSync(projects)) return [];
  const files = [];
  for (const project of readdirSync(projects)) {
    const main = join(projects, project, `${session}.jsonl`);
    if (existsSync(main)) files.push({ path: main, agent: null });
    const subagents = join(projects, project, session, "subagents");
    if (existsSync(subagents)) {
      for (const file of readdirSync(subagents, { recursive: true }).map(String)) {
        if (/^agent-.*\.jsonl$/.test(basename(file))) {
          files.push({ path: join(subagents, file), agent: basename(file, ".jsonl").slice("agent-".length) });
        }
      }
    }
  }
  return files;
}

/**
 * When the session or its agents last wrote something, in milliseconds, or null if they never have.
 * What others write to it does not count: a message nobody answers is not work. The date of the file is not enough: Claude Code also touches it in a stopped session.
 */
export function lastActivity(session) {
  const files = transcriptFiles(session).map(({ path }) => ({ path, touched: statSync(path).mtimeMs }));
  let last = null;
  for (const { path, touched } of files.sort((a, b) => b.touched - a.touched)) {
    if (last !== null && touched <= last) break; // the rest are older
    const entry = readEntries(path).findLast((item) => item.type === "assistant" || (item.type === "user" && !isPerson(item) && !isNudge(item)));
    if (entry) last = Math.max(last ?? 0, Date.parse(entry.timestamp));
  }
  return last;
}

function readEntries(path) {
  const entries = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line) continue;
    try {
      const entry = JSON.parse(line);
      if (entry.timestamp) entries.push(entry);
    } catch {
      // the line being written right now
    }
  }
  return entries;
}

function sumUsage(entries) {
  // One response is written as several lines that repeat its id and usage: keep the last.
  const responses = new Map();
  for (const { type, message } of entries) {
    if (type === "assistant" && message?.id && message.usage) responses.set(message.id, message);
  }
  const byModel = {};
  const add = (model, usage) => {
    const total = (byModel[model] ??= { responses: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0 });
    total.responses += 1;
    total.input += usage.input_tokens ?? 0;
    total.output += usage.output_tokens ?? 0;
    total.cacheRead += usage.cache_read_input_tokens ?? 0;
    // Written for an hour instead of five minutes: it has another price.
    const hour = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0;
    total.cacheWrite += (usage.cache_creation_input_tokens ?? 0) - hour;
    total.cacheWrite1h += hour;
  };
  for (const { model, usage } of responses.values()) {
    if (model === "<synthetic>") continue; // an error message, not a response
    add(model, usage);
    // The advisor runs inside the response, with its own model. The totals above leave it out.
    for (const step of usage.iterations ?? []) {
      if (step.type === "advisor_message") add(step.model ?? "advisor", step);
    }
  }
  return Object.keys(byModel).length > 0 ? byModel : null;
}

const parts = (entry) => (Array.isArray(entry.message?.content) ? entry.message.content : []);

const textOf = (entry) => (typeof entry.message?.content === "string" ? entry.message.content : (parts(entry)[0]?.text ?? ""));

const NUDGE = "Aviso automático de la cola de factory";

/** What the queue writes in a session that has gone quiet. One line, so it is pasted as it is. */
export const nudgeText = (minutes) =>
  `${NUDGE}, no lo escribe el usuario: llevas ${minutes} minutos sin avanzar. Mira si ya ha terminado lo que esperabas (agentes, tests o comandos en segundo plano), recoge su resultado y sigue con la tarea. Si algo se ha quedado colgado, páralo y vuelve a lanzarlo. Si aún está trabajando de verdad, espera. Este aviso no contesta ninguna pregunta ni aprueba nada: si te falta una decisión del usuario, no la tomes por él; déjala escrita y termina.`;

const isNudge = (entry) => entry.type === "user" && textOf(entry).includes(NUDGE);

const NOT_A_PERSON = /^(<task-notification>|<(agent|teammate|cross-session)-message|Another Claude session)/;

/**
 * Whether a person wrote it. Tool results, background tasks that end and other agents also come as
 * user messages. `origin` says it, but some messages do not have it, such as those of other agents.
 */
function isPerson(entry) {
  if (entry.type !== "user" || entry.isMeta || parts(entry).some((part) => part.type === "tool_result")) return false;
  if (isNudge(entry)) return false;
  const text = textOf(entry);
  return entry.origin?.kind ? entry.origin.kind === "human" : !NOT_A_PERSON.test(text);
}

/** Whether Claude is waiting right now for the answer to a question or to a plan. */
export function isAsking(session) {
  const main = transcriptFiles(session).find((file) => file.agent === null);
  if (!main) return false;
  const entries = readEntries(main.path);
  const last = entries.findLast((entry) => entry.type === "assistant")?.message.id;
  const answered = entries.flatMap(parts).filter((part) => part.type === "tool_result").map((part) => part.tool_use_id);
  return entries
    .filter((entry) => entry.type === "assistant" && entry.message.id === last)
    .flatMap(parts)
    .some((part) => part.type === "tool_use" && ASKS_THE_USER.includes(part.name) && !answered.includes(part.id));
}

// What the review leaves in the background until the user answers in the PR.
const WAITS_FOR_THE_USER = /review\.mjs["']?\s+watch\b/;

const bootedAt = () => Number(process.env.FACTORY_BOOTED_AT ?? Date.now() - uptime() * 1000);

/** Joins the spans that overlap, so no minute counts twice. */
function lengthOf(spans) {
  let total = 0;
  let end = -Infinity;
  for (const [from, to] of spans.toSorted((a, b) => a[0] - b[0])) {
    total += Math.max(0, to - Math.max(from, end));
    end = Math.max(end, to);
  }
  return total;
}

/**
 * Time in which nothing moved until the user did something: from the end of a turn, or a question,
 * until they answer in the session or in the PR, and from a restart of the machine until the
 * session goes on. While an agent works, it is not waiting.
 */
function sumWaiting(main, agents) {
  const spans = [];
  // Only what they answer: their first entry copies the message of the user, with its time.
  const agentTimes = agents.filter((entry) => entry.type === "assistant").map((entry) => Date.parse(entry.timestamp));
  const watches = new Set();
  const questions = new Map();
  let turnEnd = null;
  for (const entry of main) {
    const at = Date.parse(entry.timestamp);
    if (entry.type === "assistant") {
      turnEnd = at;
      for (const part of parts(entry)) {
        if (part.type !== "tool_use") continue;
        if (ASKS_THE_USER.includes(part.name)) questions.set(part.id, at);
        if (WAITS_FOR_THE_USER.test(part.input?.command ?? "")) watches.add(part.id);
      }
    } else if (entry.type === "user" && !entry.isCompactSummary && !entry.isMeta) {
      // Those two are written by Claude Code itself and do not end the wait.
      for (const { tool_use_id: id } of parts(entry).filter((part) => part.type === "tool_result")) {
        if (questions.has(id)) spans.push([questions.get(id), at]);
        questions.delete(id);
      }
      const watch = textOf(entry).match(/^<task-notification>[\s\S]*?<tool-use-id>(.*?)<\/tool-use-id>/)?.[1];
      if (turnEnd !== null && (isPerson(entry) || watches.has(watch))) {
        spans.push([agentTimes.reduce((last, time) => (time <= at ? Math.max(last, time) : last), turnEnd), at]);
      }
      turnEnd = null;
    }
  }

  const boot = bootedAt();
  const times = [...main.map((entry) => Date.parse(entry.timestamp)), ...agentTimes];
  const before = times.filter((time) => time < boot);
  const after = times.filter((time) => time >= boot);
  if (before.length > 0 && after.length > 0) {
    spans.push([before.reduce((a, b) => Math.max(a, b)), after.reduce((a, b) => Math.min(a, b))]);
  }
  return lengthOf(spans);
}

function agentKind(path) {
  try {
    return JSON.parse(readFileSync(path.replace(/\.jsonl$/, ".meta.json"), "utf8")).agentType ?? "unknown";
  } catch {
    return "unknown";
  }
}

const cache = new Map(); // several events are often recorded at once, and transcripts are big

/**
 * { usage, waitingMs, version, agents, startedAt }, or null when there is nothing to read.
 * It counts from the message that led to `since`, because loading the skill also costs, but
 * never from before `previous`: that belongs to the run the session had before.
 */
export function readSession(session, since, previous = null) {
  const key = `${session} ${since} ${previous}`;
  if (!cache.has(key)) cache.set(key, read(session, since, previous));
  return cache.get(key);
}

function read(session, since, previous) {
  if (!/^[\w-]+$/.test(session)) return null;
  try {
    const transcripts = transcriptFiles(session).map((file) => ({ ...file, entries: readEntries(file.path) }));
    const asked = transcripts
      .filter((file) => file.agent === null)
      .flatMap((file) => file.entries)
      .filter((entry) => isPerson(entry) && Date.parse(entry.timestamp) <= Date.parse(since))
      .map((entry) => Date.parse(entry.timestamp));
    const starts = [...asked, ...(previous ? [Date.parse(previous)] : [])];
    const from = starts.length > 0 ? Math.max(...starts) : Date.parse(since);
    const files = transcripts.map((file) => ({ ...file, entries: file.entries.filter((entry) => Date.parse(entry.timestamp) >= from) }));
    const all = files.flatMap((file) => file.entries);
    const main = files.filter((file) => file.agent === null).flatMap((file) => file.entries);
    const ofAgents = files.filter((file) => file.agent !== null).flatMap((file) => file.entries);
    if (all.length === 0) return null;
    return {
      startedAt: from,
      usage: sumUsage(all),
      waitingMs: main.length > 0 ? sumWaiting(main, ofAgents) : null,
      version: all.findLast((entry) => entry.version)?.version ?? null,
      agents: files
        .filter((file) => file.agent !== null && file.entries.length > 0)
        .map(({ path, agent, entries }) => ({
          agent,
          kind: agentKind(path),
          usage: sumUsage(entries),
          startedAt: entries[0].timestamp,
          durationMs: Date.parse(entries.at(-1).timestamp) - Date.parse(entries[0].timestamp),
        })),
    };
  } catch {
    return null;
  }
}
