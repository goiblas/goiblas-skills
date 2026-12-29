// Notifications on the Mac. Only for what would otherwise be lost in silence.

import { spawnSync } from "node:child_process";

import { HERDR_BUNDLE, showCommand } from "./herdr.mjs";

const LIMIT = 10_000; // the first time, terminal-notifier waits until the user gives it permission

// It reads each value as a property list, so one that starts with "[" would be lost. It drops this backslash.
const literal = (text) => `\\${text}`;

/** What a click does: opens `url`, or brings Herdr to the front and, with `terminal`, shows that session. */
function onClick({ url, terminal }) {
  if (url) return ["-open", url];
  return ["-activate", HERDR_BUNDLE, ...(terminal ? ["-execute", literal(showCommand(terminal))] : [])];
}

/** With terminal-notifier. If it is missing or cannot, with osascript, where a click leads nowhere useful. */
export function notify(title, body, target = {}) {
  const { status } = spawnSync("terminal-notifier", ["-title", literal(title), "-message", literal(body), ...onClick(target)], { stdio: "ignore", timeout: LIMIT });
  if (status === 0) return;
  spawnSync("osascript", ["-e", "on run argv", "-e", "display notification (item 2 of argv) with title (item 1 of argv)", "-e", "end run", title, body]);
}
