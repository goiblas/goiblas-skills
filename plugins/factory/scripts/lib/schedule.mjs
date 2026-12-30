// The weekly retro. The timer of the followups asks here if it is time to open it.

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { dataDir } from "./paths.mjs";

export const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const path = () => join(dataDir(), "schedule.json");

export const readSchedule = () => (existsSync(path()) ? JSON.parse(readFileSync(path(), "utf8")) : null);
export const removeSchedule = () => rmSync(path(), { force: true });

export function saveSchedule({ day, time, cwd, harness = "claude", lastRun = new Date().toISOString() }) {
  if (!DAYS.includes(day)) throw new Error(`day must be one of: ${DAYS.join(", ")}`);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('time must look like "09:00"');
  writeFileSync(path(), `${JSON.stringify({ day, time, cwd, harness, lastRun }, null, 2)}\n`);
}

/** Whether its moment has passed since the last run. If the Mac was asleep, it runs on waking. */
export function isDue({ day, time, lastRun }, now = new Date()) {
  const [hours, minutes] = time.split(":").map(Number);
  const latest = new Date(now);
  latest.setHours(hours, minutes, 0, 0);
  latest.setDate(latest.getDate() - ((latest.getDay() - DAYS.indexOf(day) + 7) % 7));
  if (latest > now) latest.setDate(latest.getDate() - 7);
  return latest > new Date(lastRun);
}
