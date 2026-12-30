// Which program runs a session: Claude Code or Codex. The flow is the same in both. What changes
// is how a session is launched, and that lives here.

import { dataDir } from "./paths.mjs";

/**
 * The program of `session` or, without it, the one that runs this command. Both variables can be
 * there when one was launched from the other, so the id decides whenever it is known.
 */
export function harnessOf(session) {
  const thread = process.env.CODEX_THREAD_ID;
  if (session) return session === thread ? "codex" : "claude";
  return thread && !process.env.CLAUDECODE ? "codex" : "claude";
}

const quote = (text) => `'${text.replaceAll("'", `'\\''`)}'`;

/**
 * The sandbox of Codex, open to what every task needs: the network, for GitHub and the
 * dependencies, and the folder with the events. For the rest it asks, and `auto` lets its reviewer answer.
 */
export const sandboxFlags = (permissionMode) => [
  ...(permissionMode === "auto" ? ["--approve-for-me"] : ["--sandbox", "workspace-write", "--ask-for-approval", "on-request"]),
  "--add-dir",
  dataDir(),
  "-c",
  "sandbox_workspace_write.network_access=true",
];

/** The shell command that opens Codex with a skill. Never put the text of a task in it. */
export function codexCommand(prompt, { permissionMode = "auto", model, effort, env = {} } = {}) {
  const flags = [
    "--no-daemon", // the daemon would not pass the variables on
    ...sandboxFlags(permissionMode),
    "-c",
    "check_for_update_on_startup=false", // its question would hold the session
    ...(model ? ["-m", model] : []),
    ...(effort ? ["-c", `model_reasoning_effort=${effort}`] : []),
  ];
  const variables = Object.entries(env).map(([name, value]) => `${name}=${quote(value)} `).join("");
  return `${variables}codex ${flags.map((flag) => (/^[\w./=-]+$/.test(flag) ? flag : quote(flag))).join(" ")} ${quote(prompt)}`;
}
