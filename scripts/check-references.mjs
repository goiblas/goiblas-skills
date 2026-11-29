#!/usr/bin/env node
// Fails when a `goiblas:<name>` reference points to a skill or agent that does not exist.
// A renamed skill keeps working in its own folder while the skills that call it break silently.
//
// Usage: node scripts/check-references.mjs
// Exit codes: 0 every reference resolves, 1 one or more dangle.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const PLUGIN = "goiblas";
const REFERENCE = new RegExp(`\\b${PLUGIN}:([a-z0-9][a-z0-9-]*)`, "g");
const SKIPPED_DIRS = new Set([".git", "node_modules"]);

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const pluginRoot = join(repoRoot, "plugins", PLUGIN);

function listDir(dir) {
  return existsSync(dir) ? readdirSync(dir) : [];
}

function registeredNames() {
  const skills = listDir(join(pluginRoot, "skills")).filter((name) =>
    existsSync(join(pluginRoot, "skills", name, "SKILL.md")),
  );
  const agents = listDir(join(pluginRoot, "agents"))
    .filter((file) => file.endsWith(".md"))
    .map((file) => basename(file, ".md"));
  return new Set([...skills, ...agents]);
}

function* markdownFiles(dir) {
  for (const entry of readdirSync(dir)) {
    if (SKIPPED_DIRS.has(entry)) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* markdownFiles(path);
    else if (entry.endsWith(".md")) yield path;
  }
}

const known = registeredNames();
const dangling = [];

for (const file of markdownFiles(repoRoot)) {
  readFileSync(file, "utf8")
    .split("\n")
    .forEach((line, index) => {
      for (const [reference, name] of line.matchAll(REFERENCE)) {
        if (!known.has(name)) dangling.push(`${relative(repoRoot, file)}:${index + 1}  ${reference}`);
      }
    });
}

if (dangling.length > 0) {
  console.error(`Unknown references (registered: ${[...known].sort().join(", ")}):`);
  for (const entry of dangling) console.error(`  ${entry}`);
  process.exit(1);
}

console.log(`All ${PLUGIN}: references resolve (${known.size} skills and agents).`);
