// The plugin has no `version` on purpose, so the flow is identified by the content of its
// skills, agents and workflows. Comparing events before and after a change needs this.

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const pluginRoot = fileURLToPath(new URL("../..", import.meta.url));

export function flowVersion() {
  const hash = createHash("sha256");
  for (const dir of ["agents", "skills", "workflows"]) {
    const root = join(pluginRoot, dir);
    if (!existsSync(root)) continue;
    const files = readdirSync(root, { recursive: true })
      .map(String)
      .filter((file) => /\.(md|js)$/.test(file))
      .sort();
    for (const file of files) hash.update(`${dir}/${file}\0`).update(readFileSync(join(root, file)));
  }
  return hash.digest("hex").slice(0, 10);
}
