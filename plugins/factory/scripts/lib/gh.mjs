import { spawnSync } from "node:child_process";

export function runGh(args, input) {
  const result = spawnSync("gh", args, { input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout.trim(), stderr: result.stderr.trim() };
}

export function gh(args, input) {
  const { status, stdout, stderr } = runGh(args, input);
  if (status !== 0) throw new Error(stderr || `gh exited with ${status}`);
  return stdout;
}
