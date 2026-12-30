// The time in which a session waited, whatever program it runs in.

import { uptime } from "node:os";

/** Null where nobody can ask: the sandbox of Codex on the Mac forbids it. */
function bootedAt() {
  try {
    return Number(process.env.FACTORY_BOOTED_AT ?? Date.now() - uptime() * 1000);
  } catch {
    return null;
  }
}

/** Joins the spans that overlap, so no minute counts twice. */
export function lengthOf(spans) {
  let total = 0;
  let end = -Infinity;
  for (const [from, to] of spans.toSorted((a, b) => a[0] - b[0])) {
    total += Math.max(0, to - Math.max(from, end));
    end = Math.max(end, to);
  }
  return total;
}

/** From the last thing a session did before the machine restarted to the first one after, or nothing. */
export function restartSpans(times) {
  const boot = bootedAt();
  if (boot === null) return [];
  const before = times.filter((time) => time < boot);
  const after = times.filter((time) => time >= boot);
  if (before.length === 0 || after.length === 0) return [];
  return [[before.reduce((a, b) => Math.max(a, b)), after.reduce((a, b) => Math.min(a, b))]];
}
