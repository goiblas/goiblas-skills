// The agents of this plugin in Codex, whose plugins cannot carry them: each one is a `codex exec`
// with the instructions of agents/<type>.md in front of its task.

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

import { noteAgent } from "./codex-sessions.mjs";
import { settingsOf } from "./codex-usage.mjs";
import { sandboxFlags } from "./harness.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));

/** A text of the plugin as Codex needs it: without its header and with the real folders. */
function instructionsOf(type) {
  const path = join(root, "agents", `${type}.md`);
  if (!/^[a-z-]+$/.test(type) || !existsSync(path)) throw new Error(`there is no agent "${type}"`);
  return readFileSync(path, "utf8")
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .replaceAll("${CLAUDE_PLUGIN_ROOT}", root.replace(/\/$/, ""))
    .trim();
}

/** What the API of OpenAI accepts: every key required and no other allowed. The optional ones can be null. */
export function strictSchema(schema) {
  if (schema.enum) return { type: "string", ...schema };
  if (schema.type === "array") return { ...schema, items: strictSchema(schema.items) };
  if (schema.type !== "object") return schema;
  const orNull = ({ type, ...rest }) => ({ ...rest, type: [type, "null"], ...(rest.enum && { enum: [...rest.enum, null] }) });
  const properties = Object.entries(schema.properties).map(([key, value]) => {
    const strict = strictSchema(value);
    return [key, schema.required.includes(key) ? strict : orNull(strict)];
  });
  return { ...schema, properties: Object.fromEntries(properties), required: Object.keys(schema.properties), additionalProperties: false };
}

/**
 * Without this, --approve-for-me writes the folder as trusted in the configuration of the user, once
 * per worktree. Said in the call, it is only for the agent, which works for a session they already let in there.
 */
const trust = (cwd) => ["-c", `projects={${JSON.stringify(realpathSync(cwd))}={trust_level="trusted"}}`];

/** The answer as the schema of the plugin wants it: what was optional and came as null is not there. */
export function withoutNulls(value) {
  if (Array.isArray(value)) return value.map(withoutNulls);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== null).map(([key, item]) => [key, withoutNulls(item)]));
}

// The skills name models of Claude. In Codex the agent uses the one of the session.
const isOfClaude = (model) => /^(claude|opus|sonnet|haiku|fable)\b/.test(model);

const running = new Set();
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) {
  process.on(signal, () => {
    for (const child of running) child.kill("SIGTERM");
    process.exit(1);
  });
}

/**
 * Runs an agent until it ends and returns { agent, answer }, with the answer already read if there
 * is a schema. `type` is one of agents/, or null for one without instructions of its own, and
 * `resume` the id of one that already ran. `onStart` gets its id. Throws if it does not finish.
 */
export async function runAgent({ type = null, prompt, cwd, model, effort, schema, resume, onStart = () => {} }) {
  const session = process.env.CODEX_THREAD_ID;
  const own = settingsOf(session);
  const use = { model: model && !isOfClaude(model) ? model : own.model, effort: effort ?? own.effort };
  const dir = mkdtempSync(join(tmpdir(), "factory-agent-"));
  try {
    const out = join(dir, "answer");
    const flags = ["--json", "--skip-git-repo-check", "-o", out];
    if (use.model) flags.push("-m", use.model);
    if (use.effort) flags.push("-c", `model_reasoning_effort=${use.effort}`);
    if (schema) {
      writeFileSync(join(dir, "schema.json"), JSON.stringify(strictSchema(schema)));
      flags.push("--output-schema", join(dir, "schema.json"));
    }
    const text = [
      ...(type && !resume ? [instructionsOf(type), "---"] : []),
      prompt,
      ...(schema ? ["Tu respuesta final es solo el JSON con la forma que se te pide. Sustituye a cualquier otro formato de salida. Lo que no aplique, `null`."] : []),
    ].join("\n\n");

    // The variable is of the session, and an agent is another one.
    const { FACTORY_LAUNCH: _, ...env } = process.env;
    // All of them after `exec`: a -c there makes Codex forget the ones before it.
    const args = ["exec", ...sandboxFlags("auto"), ...trust(cwd), ...flags, ...(resume ? ["resume", resume] : []), "-"];
    const child = spawn("codex", args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    running.add(child);
    const ended = new Promise((done, fail) => child.on("error", fail).on("close", done));
    ended.catch(() => {}); // looked at below
    let errors = "";
    child.stderr.on("data", (data) => (errors = (errors + data).slice(-2000)));
    child.stdin.on("error", () => {}); // it ended without reading it: the exit code says why
    child.stdin.end(text);

    let agent = resume ?? null;
    let failure = null;
    for await (const line of createInterface({ input: child.stdout })) {
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        continue;
      }
      if (event.type === "thread.started") {
        agent = event.thread_id;
        if (session) noteAgent(session, { agent, kind: type ? `factory:${type}` : "general-purpose" });
        onStart(agent);
      }
      if (event.type === "turn.failed") failure = event.error?.message;
    }
    const code = await ended.finally(() => running.delete(child));
    if (code !== 0 || failure) throw new Error(`the agent did not finish: ${failure ?? (errors.trim() || `exit code ${code}`)}`);
    const answer = existsSync(out) ? readFileSync(out, "utf8").trim() : "";
    if (!answer) throw new Error("the agent answered nothing");
    return { agent, answer: schema ? withoutNulls(JSON.parse(answer)) : answer };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
