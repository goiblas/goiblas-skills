// Tokens spent by a session since a given moment, per model, subagents included.
//
// Read from Claude Code's transcripts, whose format is internal and can change in any release.
// When nothing usable is found this returns null, never zeros: "unknown" must not look like "free".

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

function transcriptFiles(session) {
  const projects = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects");
  if (!existsSync(projects)) return [];
  const files = [];
  for (const project of readdirSync(projects)) {
    const main = join(projects, project, `${session}.jsonl`);
    if (existsSync(main)) files.push(main);
    const subagents = join(projects, project, session, "subagents");
    if (existsSync(subagents)) {
      for (const file of readdirSync(subagents, { recursive: true }).map(String)) {
        if (file.endsWith(".jsonl")) files.push(join(subagents, file));
      }
    }
  }
  return files;
}

export function readUsage(session, since) {
  if (!/^[\w-]+$/.test(session)) return null;
  try {
    const from = Date.parse(since);
    // One response is written as several lines that repeat its id and usage: keep the last.
    const responses = new Map();
    for (const file of transcriptFiles(session)) {
      for (const line of readFileSync(file, "utf8").split("\n")) {
        if (!line.includes('"usage"')) continue;
        let entry;
        try {
          entry = JSON.parse(line);
        } catch {
          continue; // the line being written right now
        }
        const { id, model, usage } = entry.message ?? {};
        if (entry.type !== "assistant" || !id || !usage || !(Date.parse(entry.timestamp) >= from)) continue;
        responses.set(id, { model, usage });
      }
    }
    if (responses.size === 0) return null;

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
      add(model, usage);
      // The advisor runs inside the response, with its own model. The totals above leave it out.
      for (const step of usage.iterations ?? []) {
        if (step.type === "advisor_message") add(step.model ?? "advisor", step);
      }
    }
    return byModel;
  } catch {
    return null;
  }
}
