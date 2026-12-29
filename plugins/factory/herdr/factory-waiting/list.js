// Who waits for the user, from the queues of factory and the agents of Herdr. Pure.

const STALE_MS = 10 * 60_000; // the queue looks every minute
const KEEP_MS = 7 * 24 * 3_600_000;

/** Folders of queues recent enough to matter. Their name starts with the UTC time: 20260131-0900-ab12. */
export const recentFolders = (names, now) => {
  const oldest = new Date(now - KEEP_MS - 24 * 3_600_000).toISOString().slice(0, 10).replaceAll("-", "");
  return names.filter((name) => /^\d{8}-/.test(name) && name.slice(0, 8) >= oldest);
};

/**
 * One row per task or agent that waits, the longest first. `agents` are those of Herdr, live, and
 * `hidden` the keys the user has taken away. A row without `terminal` can only open its PR.
 */
export function waiting({ batches, agents, hidden = [], now }) {
  const live = new Map(agents.map((agent) => [agent.address, agent]));
  const newest = new Map(); // the same task can be in two queues: the last one knows
  for (const batch of batches.toSorted((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    for (const task of batch.tasks) if (task.state !== "queued" && task.state !== "skipped") newest.set(`${batch.repo}#${task.issue}`, { batch, task });
  }

  const rows = [];
  for (const [id, { batch, task }] of newest) {
    if (!["waiting", "failed"].includes(task.state)) continue;
    if (batch.finishedAt && now - Date.parse(batch.finishedAt) > KEEP_MS) continue;
    const agent = live.get(task.pane);
    // Answered already: the queue takes a minute to notice.
    if (agent?.status === "working") continue;
    if (!agent && !task.pr) continue;
    rows.push({
      key: `${id}@${task.settledAt}`,
      title: `#${task.issue} ${task.title}`,
      project: batch.repo.split("/")[1],
      reason: task.reason ?? "Te necesita",
      failed: task.state === "failed",
      since: Date.parse(task.settledAt),
      stale: now - Date.parse(batch.seenAt ?? batch.createdAt) > STALE_MS,
      terminal: agent ? task.pane : null,
      pr: task.pr ? { number: task.pr, url: `https://github.com/${batch.repo}/pull/${task.pr}` } : null,
    });
  }

  const listed = new Set(rows.map((row) => row.terminal));
  for (const agent of agents) {
    if (agent.status !== "blocked" || listed.has(agent.address)) continue;
    rows.push({
      key: `${agent.address}@${agent.since}`,
      title: agent.space_name,
      project: null,
      reason: "Espera un permiso o una respuesta",
      failed: false,
      since: agent.since,
      stale: false,
      terminal: agent.address,
      pr: null,
    });
  }
  return rows.filter((row) => !hidden.includes(row.key)).sort((a, b) => (a.since ?? now) - (b.since ?? now));
}

export function ageText(ms) {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h` : `${Math.floor(hours / 24)} d`;
}
