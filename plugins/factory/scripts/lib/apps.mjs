import { spawnSync } from "node:child_process";

import { stopSession } from "./processes.mjs";

/** Every folder of the project of the current one: the main one and its worktrees. */
function projectFolders() {
  const { status, stdout, stderr } = spawnSync("git", ["worktree", "list", "--porcelain"], { encoding: "utf8" });
  if (status !== 0) throw new Error(`git worktree: ${stderr?.trim()}`);
  return [...stdout.matchAll(/^worktree (.*)$/gm)].map((match) => match[1]);
}

/** Stops what the session has left running in the project and says it in one line. */
export async function stopApps(session) {
  const { stopped, left } = await stopSession({ session, folders: projectFolders() });
  const message = stopped.length > 0 ? `Stopped ${stopped.length} processes that this session had left running` : "Nothing of this session was running";
  return { stopped, left, message: left.length > 0 ? `${message}. Still running: ${left.map((command) => command.slice(0, 80)).join(", ")}` : message };
}
