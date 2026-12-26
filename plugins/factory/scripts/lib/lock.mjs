// One thing at a time per repo on this machine: several sessions can be merging and tidying up.

import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { dataDir } from "./paths.mjs";

const POLL_MS = 500;
const HALF_MADE_MS = 10_000; // a lock without its owner written down, because the process died in between

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function isAbandoned(path) {
  try {
    process.kill(Number(readFileSync(join(path, "pid"), "utf8")), 0);
    return false;
  } catch (error) {
    if (error.code === "ESRCH") return true;
    if (error.code !== "ENOENT") return false; // EPERM: alive, but not ours
    try {
      return Date.now() - statSync(path).mtimeMs > HALF_MADE_MS;
    } catch {
      return false; // released just now
    }
  }
}

/** Takes the lock and returns the function that releases it. Throws after `waitMs`. */
export function lock(name, waitMs) {
  const dir = join(dataDir(), "locks");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, name.toLowerCase().replace(/[^\w.-]+/g, "-"));
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      mkdirSync(path);
      writeFileSync(join(path, "pid"), String(process.pid));
      let held = true;
      return () => {
        if (held) rmSync(path, { recursive: true, force: true }); // the second time it could be someone else's
        held = false;
      };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    if (isAbandoned(path)) rmSync(path, { recursive: true, force: true });
    else if (Date.now() > deadline) throw new Error(`another session has been busy with ${name} for too long`);
    else sleep(POLL_MS);
  }
}
