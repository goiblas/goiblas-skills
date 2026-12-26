// What a session has spent since a given moment: tokens per model, subagents included, time
// waiting for the user, and one summary per subagent.
//
// Read from Claude Code's transcripts, whose format is internal and can change in any release.
// What cannot be read is null, never zero: "unknown" must not look like "free".

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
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

function readEntries(path, from) {
  const entries = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line) continue;
    try {
      const entry = JSON.parse(line);
      if (Date.parse(entry.timestamp) >= from) entries.push(entry);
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
    const total = (byModel[model] ??= { responses: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
    total.responses += 1;
    total.input += usage.input_tokens ?? 0;
    total.output += usage.output_tokens ?? 0;
    total.cacheRead += usage.cache_read_input_tokens ?? 0;
    total.cacheWrite += usage.cache_creation_input_tokens ?? 0;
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

/** From the end of a turn, or a question, until the user answers. */
function sumWaiting(entries) {
  let waiting = 0;
  let turnEnd = null;
  const questions = new Map();
  for (const entry of entries) {
    const at = Date.parse(entry.timestamp);
    if (entry.type === "assistant") {
      turnEnd = at;
      for (const part of parts(entry)) {
        if (part.type === "tool_use" && ASKS_THE_USER.includes(part.name)) questions.set(part.id, at);
      }
    } else if (entry.type === "user") {
      const results = parts(entry).filter((part) => part.type === "tool_result");
      for (const { tool_use_id: id } of results) {
        if (questions.has(id)) waiting += at - questions.get(id);
        questions.delete(id);
      }
      const text = typeof entry.message?.content === "string" ? entry.message.content : (parts(entry)[0]?.text ?? "");
      // A background task that ends also comes as a user message.
      const isPerson = results.length === 0 && !entry.isMeta && !text.startsWith("<task-notification>");
      if (isPerson && turnEnd !== null) waiting += at - turnEnd;
      turnEnd = null;
    }
  }
  return waiting;
}

function agentKind(path) {
  try {
    return JSON.parse(readFileSync(path.replace(/\.jsonl$/, ".meta.json"), "utf8")).agentType ?? "unknown";
  } catch {
    return "unknown";
  }
}

const cache = new Map(); // several events are often recorded at once, and transcripts are big

/** { usage, waitingMs, version, agents }, or null when there is nothing to read. */
export function readSession(session, since) {
  const key = `${session} ${since}`;
  if (!cache.has(key)) cache.set(key, read(session, since));
  return cache.get(key);
}

function read(session, since) {
  if (!/^[\w-]+$/.test(session)) return null;
  try {
    const from = Date.parse(since);
    const files = transcriptFiles(session).map((file) => ({ ...file, entries: readEntries(file.path, from) }));
    const all = files.flatMap((file) => file.entries);
    const main = files.filter((file) => file.agent === null).flatMap((file) => file.entries);
    if (all.length === 0) return null;
    return {
      usage: sumUsage(all),
      waitingMs: main.length > 0 ? sumWaiting(main) : null,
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
