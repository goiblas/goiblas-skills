// Whether this computer can take one more copy of the app of a project right now.
//
// A Mac short of memory does not stop: it swaps, everything takes minutes and the tests fail for
// lack of time. Swap in use says nothing by itself: it stays there long after it was needed.

import { spawnSync } from "node:child_process";
import { availableParallelism, loadavg } from "node:os";

const MIN_FREE = 40; // % of memory. Seen: 66 with nothing going, 27 with apps taking a minute to answer
const MAX_LOAD = 2; // per core, over 5 minutes. Seen: 0.5 and more than 5 in those same moments

/** Why there is no room, or null. `pressure` is 1 when macOS is fine. `mac` says that memory has to be known. */
export function whyNoRoom({ mac = false, pressure, free, load, cores }) {
  if (mac && (pressure === undefined || free === undefined)) return "the memory cannot be read";
  if (pressure > 1) return "macOS is short of memory";
  if (free < MIN_FREE) return `only ${free}% of the memory is free`;
  if (load / cores > MAX_LOAD) return `the load is ${load.toFixed(1)} with ${cores} cores`;
  return null;
}

function sysctl(name) {
  const value = Number.parseInt(spawnSync("sysctl", ["-n", name], { encoding: "utf8" }).stdout, 10);
  return Number.isNaN(value) ? undefined : value;
}

export const measure = () => ({
  ...(process.platform === "darwin" && { mac: true, pressure: sysctl("kern.memorystatus_vm_pressure_level"), free: sysctl("kern.memorystatus_level") }),
  load: loadavg()[1],
  cores: availableParallelism(),
});
