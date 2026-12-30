// The same as usage.mjs, for the sessions of Codex: it reads its rollouts, whose format is internal too.
//
// An agent is another session, with its own rollout. Codex does not say who launched it, so this
// plugin writes it down (see codex-sessions.mjs).

import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

import { agentsOf } from "./codex-sessions.mjs";
import { isNudgeText } from "./nudge.mjs";
import { lengthOf, restartSpans } from "./time-spans.mjs";

const paths = new Map();

/** The files of a folder and the ones inside it. A folder that cannot be read has none: a session of Claude must not notice. */
function filesOf(dir) {
  try {
    return readdirSync(dir, { recursive: true }).map((file) => join(dir, String(file)));
  } catch {
    return [];
  }
}

function rolloutPath(session) {
  if (!/^[\w-]+$/.test(session ?? "")) return null;
  if (!paths.has(session)) {
    const home = process.env.CODEX_HOME || join(homedir(), ".codex");
    // Going back in a session leaves the old file and starts another, with one more id at the end.
    const name = new RegExp(`^rollout-.*-${session}(_[\\w-]+)?\\.jsonl$`);
    const found = ["sessions", "archived_sessions"]
      .flatMap((dir) => filesOf(join(home, dir)))
      .filter((path) => name.test(basename(path)))
      .sort()
      .at(-1);
    if (!found) return null; // it can appear later
    paths.set(session, found);
  }
  return paths.get(session);
}

export const isCodexSession = (session) => rolloutPath(session) !== null;

/** [{ at, type, ...payload }] */
function parse(path) {
  const entries = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line) continue;
    try {
      const { timestamp, type, payload } = JSON.parse(line);
      const at = Date.parse(timestamp);
      if (payload && !Number.isNaN(at)) entries.push({ ...payload, at, type: type === "event_msg" || type === "response_item" ? payload.type : type });
    } catch {
      // the line being written right now
    }
  }
  return entries;
}

const entriesOf = (session) => (isCodexSession(session) ? parse(rolloutPath(session)) : []);

const textOf = (entry) => (entry.item.content ?? []).map((part) => part.text ?? "").join("\n");

/** What someone wrote, and not the skills or the context that Codex adds as if the user had. */
const isWritten = (entry) => entry.type === "item_completed" && entry.item?.type === "UserMessage";

const isPerson = (entry) => isWritten(entry) && !isNudgeText(textOf(entry));

const WORK = ["reasoning", "function_call", "function_call_output", "custom_tool_call", "custom_tool_call_output"];

/** When the session or its agents last did something, in milliseconds, or null. */
export function lastActivity(session) {
  const times = [session, ...agentsOf(session).map(({ agent }) => agent)]
    .map((id) => entriesOf(id).findLast((entry) => WORK.includes(entry.type) || (entry.type === "message" && entry.role === "assistant"))?.at)
    .filter(Boolean);
  return times.length > 0 ? Math.max(...times) : null;
}

/** Whether it waits for the answer to a question with options. One written in the chat just ends the turn. */
export function isAsking(session) {
  const entries = entriesOf(session);
  const call = entries.findLast((entry) => entry.type === "function_call" && entry.name === "request_user_input");
  return Boolean(call) && !entries.some((entry) => entry.type === "function_call_output" && entry.call_id === call.call_id);
}

const settings = (entries) => entries.findLast((entry) => entry.type === "turn_context");

/** { model, effort } a session is using, so its agents use the same. Empty if it cannot be read. */
export function settingsOf(session) {
  const { model, effort } = settings(entriesOf(session)) ?? {};
  return { ...(model && { model }), ...(typeof effort === "string" && { effort }) };
}

/** Whether another agent, and not the user, answers the permissions a session asks for. */
export const isReviewedAlone = (session) => settings(entriesOf(session))?.approvals_reviewer === "auto_review";

const CAUSES = [
  [/limit_exceeded$/, "rate-limit"],
  [/^(server_overloaded|internal_server_error|http_connection_failed|response_)/, "server-error"],
  [/^unauthorized$/, "account"],
  [/^too_many_denials$/, "denied"],
];

/** The turns that broke off: [{ at, cause }], with the causes of hook.mjs. */
export function failuresOf(session) {
  return entriesOf(session).flatMap(({ type, at, error }) => {
    const info = type === "task_complete" && error?.codex_error_info;
    if (!info) return [];
    const name = typeof info === "string" ? info : Object.keys(info)[0];
    const cause = CAUSES.find(([pattern]) => pattern.test(name))?.[1];
    return cause ? [{ at, cause }] : [];
  });
}

/** [{ at, model, usage }], one per response. It needs the whole session: the model and the total come from before. Versions before `token_usage_record` only leave `token_count`. */
function responsesOf(entries) {
  const records = entries.filter((entry) => entry.type === "token_usage_record");
  if (records.length > 0) return [...new Map(records.map((entry) => [entry.response_id, entry])).values()];
  const responses = [];
  let model = null;
  let total = null;
  for (const entry of entries) {
    if (entry.type === "turn_context") model = entry.model;
    if (entry.type !== "token_count" || !entry.info?.last_token_usage) continue;
    // It is written again, with the same total, when only the limits change.
    const now = entry.info.total_token_usage?.total_tokens;
    if (now !== total) responses.push({ at: entry.at, model: model ?? "unknown", usage: entry.info.last_token_usage });
    total = now;
  }
  return responses;
}

function sumUsage(responses) {
  const byModel = {};
  for (const { model, usage } of responses) {
    const total = (byModel[model] ??= { responses: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0 });
    const cached = usage.cached_input_tokens ?? 0;
    const written = usage.cache_write_input_tokens ?? 0;
    total.responses += 1;
    total.input += Math.max(0, (usage.input_tokens ?? 0) - cached - written); // OpenAI counts them inside, Claude apart
    total.output += usage.output_tokens ?? 0;
    total.cacheRead += cached;
    total.cacheWrite += written;
  }
  return Object.keys(byModel).length > 0 ? byModel : null;
}

/** From the end of a turn, or a question, until the user answers. Its agents work inside the turn, so they never overlap. */
function sumWaiting(entries) {
  const spans = restartSpans(entries.map(({ at }) => at));
  const questions = new Map();
  let turnEnd = null;
  for (const entry of entries) {
    if (["task_complete", "turn_aborted"].includes(entry.type)) turnEnd = entry.at;
    else if (entry.type === "function_call" && entry.name === "request_user_input") questions.set(entry.call_id, entry.at);
    else if (entry.type === "function_call_output" && questions.has(entry.call_id)) spans.push([questions.get(entry.call_id), entry.at]);
    else if (isWritten(entry)) {
      if (turnEnd !== null && isPerson(entry)) spans.push([turnEnd, entry.at]);
      turnEnd = null;
    }
  }
  return lengthOf(spans);
}

/** Like readSession in usage.mjs, with the effort: Codex does not give it to its commands. */
export function readSession(session, since, previous) {
  try {
    const all = entriesOf(session);
    const asked = all.filter((entry) => isPerson(entry) && entry.at <= Date.parse(since)).map(({ at }) => at);
    const starts = [...asked, ...(previous ? [Date.parse(previous)] : [])];
    const from = starts.length > 0 ? starts.reduce((a, b) => Math.max(a, b)) : Date.parse(since);
    const after = (entries) => entries.filter(({ at }) => at >= from);
    const main = after(all);
    const agents = agentsOf(session)
      .map((known) => ({ ...known, all: entriesOf(known.agent) }))
      .map(({ agent, kind, all: own }) => ({ agent, kind, entries: after(own), responses: after(responsesOf(own)) }))
      .filter(({ entries }) => entries.length > 0);
    if (main.length === 0 && agents.length === 0) return null;
    const version = all.find((entry) => entry.type === "session_meta")?.cli_version;
    return {
      startedAt: from,
      usage: sumUsage([...after(responsesOf(all)), ...agents.flatMap(({ responses }) => responses)]),
      waitingMs: main.length > 0 ? sumWaiting(main) : null,
      version: version ? `codex ${version}` : null,
      effort: settingsOf(session).effort ?? null,
      agents: agents.map(({ agent, kind, entries, responses }) => ({
        agent,
        kind,
        usage: sumUsage(responses),
        startedAt: new Date(entries[0].at).toISOString(),
        durationMs: entries.at(-1).at - entries[0].at,
      })),
    };
  } catch {
    return null;
  }
}
