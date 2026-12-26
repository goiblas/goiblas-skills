// The clock: a macOS LaunchAgent that runs `followup.mjs tick` every few minutes.
//
// It runs a copy of the scripts, because the plugin's own folder changes with every update.

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { dataDir } from "./paths.mjs";

const LABEL = "com.goiblas.factory.followups";
const INTERVAL_SECONDS = 300;

const scripts = fileURLToPath(new URL("..", import.meta.url));
const copy = () => join(dataDir(), "timer");
const plistPath = () => join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
const lastTick = () => join(dataDir(), "last-tick");
const domain = () => `gui/${userInfo().uid}`;

const escape = (value) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function findNode() {
  // The one in PATH and not process.execPath: Homebrew's real path has the version in it.
  const dir = process.env.PATH.split(delimiter).find((item) => existsSync(join(item, "node")));
  return dir ? join(dir, "node") : process.execPath;
}

function plist() {
  const log = escape(join(dataDir(), "timer.log"));
  // launchd starts with almost no PATH: gh, herdr, claude and git would not be found.
  const env = { PATH: process.env.PATH, FACTORY_HOME: dataDir() };
  if (process.env.HERDR_SESSION) env.HERDR_SESSION = process.env.HERDR_SESSION;
  const variables = Object.entries(env).map(([key, value]) => `    <key>${key}</key><string>${escape(value)}</string>`);
  const args = [findNode(), join(copy(), "followup.mjs"), "tick"].map((item) => `    <string>${escape(item)}</string>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args.join("\n")}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
${variables.join("\n")}
  </dict>
  <key>StartInterval</key><integer>${INTERVAL_SECONDS}</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>${log}</string>
  <key>StandardErrorPath</key><string>${log}</string>
</dict>
</plist>
`;
}

export const isInstalled = () => existsSync(plistPath());

/** Brings the copy up to date with the plugin. */
export function refresh() {
  rmSync(copy(), { recursive: true, force: true });
  cpSync(scripts, copy(), { recursive: true });
}

export function install() {
  if ((process.env.FACTORY_PLATFORM ?? process.platform) !== "darwin") throw new Error("the timer only works on macOS");
  mkdirSync(dataDir(), { recursive: true, mode: 0o700 });
  mkdirSync(dirname(plistPath()), { recursive: true });
  refresh();
  if (isInstalled()) spawnSync("launchctl", ["bootout", `${domain()}/${LABEL}`]);
  writeFileSync(plistPath(), plist());
  const result = spawnSync("launchctl", ["bootstrap", domain(), plistPath()], { encoding: "utf8" });
  if (result.status !== 0) {
    rmSync(plistPath(), { force: true });
    throw new Error(`launchctl: ${result.error?.message ?? result.stderr.trim()}`);
  }
  return plistPath();
}

export function uninstall() {
  if (!isInstalled()) return false;
  spawnSync("launchctl", ["bootout", `${domain()}/${LABEL}`]);
  rmSync(plistPath(), { force: true });
  rmSync(copy(), { recursive: true, force: true });
  return true;
}

export const noteTick = () => writeFileSync(lastTick(), "");

/** Minutes since it last ran, or null if it never has. */
export function minutesSinceTick() {
  return existsSync(lastTick()) ? Math.round((Date.now() - statSync(lastTick()).mtimeMs) / 60_000) : null;
}

/** A macOS notification. Only for what would otherwise be lost in silence. */
export function notify(title, body) {
  spawnSync("osascript", ["-e", "on run argv", "-e", "display notification (item 2 of argv) with title (item 1 of argv)", "-e", "end run", title, body]);
}
