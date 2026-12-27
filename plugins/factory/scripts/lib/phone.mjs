// Notifications on the user's phone, through ntfy (https://ntfy.sh): an app without an account.
//
// Off until the user turns it on. Whoever knows the topic can read what is sent to it, so its name
// is random and the messages carry only numbers and reasons: no project, no title, no link.

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { dataDir } from "./paths.mjs";

const path = () => join(dataDir(), "phone.json");
const readTopic = () => (existsSync(path()) ? JSON.parse(readFileSync(path(), "utf8")).topic : null);

/** Turns it on, or finds it on, and returns the topic to subscribe to. */
export function turnOn() {
  const topic = readTopic() ?? `factory-${randomUUID()}`;
  mkdirSync(dataDir(), { recursive: true, mode: 0o700 });
  writeFileSync(path(), `${JSON.stringify({ topic })}\n`, { mode: 0o600 });
  return topic;
}

export const turnOff = () => rmSync(path(), { force: true });

/** Sends it if the phone is on. Throws if it could not be sent. */
export async function sendToPhone(title, message) {
  const topic = readTopic();
  if (!topic) return;
  const response = await fetch(process.env.FACTORY_NTFY_URL ?? "https://ntfy.sh/", {
    method: "POST",
    body: JSON.stringify({ topic, title, message }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`ntfy answered ${response.status}`);
}
