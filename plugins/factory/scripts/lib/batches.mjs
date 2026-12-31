// What the rest of the flow needs to know of the queues. Reads only: they are written by next.mjs.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { dataDir } from "./paths.mjs";

const ALIVE_MS = 15 * 60_000; // it is saved every minute, but a queue that has just ended takes a few to be followed

/**
 * Whether the queue that launched this task will still pass the full suite over what it merges.
 * A queue that has died, or that nobody follows any more, will not.
 */
export function suiteComes({ repo, task }, now = Date.now()) {
  const root = join(dataDir(), "batches");
  if (!task || !existsSync(root)) return false;
  return readdirSync(root).some((id) => {
    const path = join(root, id, "batch.json");
    if (!existsSync(path) || now - statSync(path).mtimeMs > ALIVE_MS) return false;
    const batch = JSON.parse(readFileSync(path, "utf8"));
    return Boolean(batch.suite) && batch.repo.toLowerCase() === repo.toLowerCase() && batch.tasks.some((item) => item.issue === task);
  });
}
