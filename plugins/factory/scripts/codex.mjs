#!/usr/bin/env node
// What Claude Code does by itself and Codex does not: the agents of this plugin, its workflows and
// being told when the user answers in the PR. codex/instructions.md says when to use each one.
//
// Usage:
//   codex.mjs agent    <type|general> --cwd <folder> [--file <prompt.md>] [--resume <agent>] [--model <m>] [--effort <e>]
//   codex.mjs workflow <name> --file <args.json> [--resume]
//   codex.mjs watch    --file <review.json> [--minutes <n>]
//
// agent takes its task from --file or from stdin. It prints its id first, and its answer when it ends.
// workflow runs workflows/<name>.js and saves what it returns next to its args, in <args>.result.json.
// With --resume, the agents that had already answered are not run again.
// watch waits outside for the user's answer in the PR and then writes in this session of Herdr.
//
// Exit codes: 0 done, 1 error, 2 watch: not inside the app of Herdr, so nothing waits,
// 3 workflow: it ran, but it has nothing to go on with. The reason is in its result.

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

import { runAgent } from "./lib/codex-agent.mjs";
import { sendToPane } from "./lib/herdr.mjs";
import { openRun, openStore } from "./lib/store.mjs";

const AsyncFunction = (async () => {}).constructor;
const self = fileURLToPath(import.meta.url);

async function runWorkflow(name, file, resuming) {
  const path = fileURLToPath(new URL(`../workflows/${name}.js`, import.meta.url));
  if (!/^[a-z-]+$/.test(name ?? "") || !existsSync(path)) throw new Error(`there is no workflow "${name}"`);
  const args = JSON.parse(readFileSync(file, "utf8"));
  if (!args.workdir) throw new Error("the args need workdir");
  const base = file.replace(/\.json$/, "");
  const saved = `${base}.answers.jsonl`;
  if (!resuming) rmSync(saved, { force: true });

  // By what was asked. The same question twice, as in two reviews of the same code, is two answers.
  const answers = new Map();
  if (existsSync(saved)) {
    for (const line of readFileSync(saved, "utf8").trim().split("\n").filter(Boolean)) {
      const { key, answer } = JSON.parse(line);
      answers.set(key, [...(answers.get(key) ?? []), answer]);
    }
  }

  // The same five things Claude Code gives to a workflow.
  const agent = async (prompt, { agentType, schema, label, model, effort }) => {
    const key = createHash("sha256").update(JSON.stringify([agentType, prompt])).digest("hex");
    const known = answers.get(key)?.shift();
    if (known) return known;
    console.log(`  ${label}: en marcha`);
    try {
      const { answer } = await runAgent({ type: agentType.replace("factory:", ""), prompt, cwd: args.workdir, model, effort, schema });
      appendFileSync(saved, `${JSON.stringify({ key, answer })}\n`);
      console.log(`  ${label}: hecho`);
      return answer;
    } catch (error) {
      console.log(`  ${label}: ${error.message}`);
      return null;
    }
  };
  const parallel = (tasks) => Promise.all(tasks.map((task) => task().catch(() => null)));
  const source = readFileSync(path, "utf8").replace("export const meta", "const meta");
  const run = new AsyncFunction("args", "agent", "parallel", "phase", "log", source);
  const result = await run(args, agent, parallel, (title) => console.log(title), console.log);
  writeFileSync(`${base}.result.json`, `${JSON.stringify(result, null, 2)}\n`);
  return { result, path: `${base}.result.json` };
}

/** Codex tends to skip what does not change the code. Told here, where it cannot be missed, it does it. */
async function warnIfUnrecorded() {
  try {
    if (openRun(await openStore(), process.env.CODEX_THREAD_ID)) return;
    console.log("AVISO: esta sesión no ha registrado su inicio. Hazlo en cuanto acabe este comando, con el `event.mjs record …started` de la skill, y no te saltes los demás registros.");
  } catch {
    // an event never stops the work
  }
}

/** The wait itself, already outside the session. */
function waitAndTell(file, minutes) {
  const review = fileURLToPath(new URL("review.mjs", import.meta.url));
  const { status, stdout } = spawnSync(process.execPath, [review, "watch", "--file", file, "--minutes", minutes], { encoding: "utf8" });
  const answer = file.replace(/(\.json)?$/, ".answer.json");
  writeFileSync(answer, stdout);
  if (status !== 0 || JSON.parse(stdout).event === "timeout") return;
  // One line and without what they wrote: this goes through a terminal.
  sendToPane(process.env.FACTORY_TERMINAL, `Hay respuesta en la PR. Está en ${answer}, con la forma que devuelve review.mjs watch. Sigue la revisión desde ahí.`);
}

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      cwd: { type: "string" },
      file: { type: "string" },
      minutes: { type: "string", default: "115" },
      model: { type: "string" },
      effort: { type: "string" },
      resume: { type: "string" },
    },
    // In a workflow it goes without a value.
    args: process.argv.slice(2).map((arg, index, all) => (arg === "--resume" && all[0] === "workflow" ? "--resume=yes" : arg)),
  });
  const [command, name] = positionals;
  const need = (key) => {
    if (!values[key]) throw new Error(`--${key} is required`);
    return resolve(values[key]);
  };

  if (command === "agent") {
    if (!name) throw new Error("which agent?");
    if (name !== "general") await warnIfUnrecorded();
    const { answer } = await runAgent({
      type: name === "general" ? null : name,
      prompt: readFileSync(values.file ? need("file") : 0, "utf8"),
      cwd: need("cwd"),
      model: values.model,
      effort: values.effort,
      resume: values.resume,
      onStart: (id) => console.log(`Agente ${id} en marcha. Para pararlo: kill ${process.pid}`),
    });
    console.log(`\n${answer}`);
  } else if (command === "workflow") {
    await warnIfUnrecorded();
    const { result, path } = await runWorkflow(name, need("file"), Boolean(values.resume));
    console.log(`Resultado en ${path}`);
    if (result.stop === "blocked" || result.plan === null) {
      console.error(`No ha terminado: ${result.reason}`);
      process.exitCode = 3;
    }
  } else if (command === "watch") {
    const file = need("file");
    if (name === "wait") {
      waitAndTell(file, values.minutes);
    } else if (!process.env.HC_TERMINAL_ID) {
      console.error("Not in the app of Herdr: nobody waits for the answer");
      process.exitCode = 2;
    } else {
      const env = { ...process.env, FACTORY_TERMINAL: process.env.HC_TERMINAL_ID };
      spawn(process.execPath, [self, "watch", "wait", "--file", file, "--minutes", values.minutes], { env, detached: true, stdio: "ignore" }).unref();
      console.log("Esperando fuera de la sesión. Termina el turno: cuando conteste, te llegará un mensaje");
    }
  } else {
    throw new Error("Usage: codex.mjs <agent|workflow|watch>");
  }
} catch (error) {
  console.error(`Codex error: ${error.message}`);
  process.exitCode = 1;
}
