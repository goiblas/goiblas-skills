#!/usr/bin/env node
// Fails when a `<plugin>:<name>` reference points to a skill, agent or workflow that does not exist.
// A renamed skill keeps working in its own folder while the skills that call it break silently.
//
// Usage: node scripts/check-references.mjs
// Exit codes: 0 every reference resolves, 1 one or more dangle.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const SKIPPED_DIRS = new Set([".git", "node_modules"]);

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const pluginsRoot = join(repoRoot, "plugins");
const plugins = readdirSync(pluginsRoot).filter((name) => statSync(join(pluginsRoot, name)).isDirectory());
const REFERENCE = new RegExp(`\\b(${plugins.join("|")}):([a-z0-9][a-z0-9-]*)`, "g");

function listDir(dir) {
  return existsSync(dir) ? readdirSync(dir) : [];
}

function registeredNames(plugin) {
  const pluginRoot = join(pluginsRoot, plugin);
  const skills = listDir(join(pluginRoot, "skills")).filter((name) =>
    existsSync(join(pluginRoot, "skills", name, "SKILL.md")),
  );
  const agents = listDir(join(pluginRoot, "agents"))
    .filter((file) => file.endsWith(".md"))
    .map((file) => basename(file, ".md"));
  const workflows = listDir(join(pluginRoot, "workflows"))
    .filter((file) => file.endsWith(".js"))
    .map((file) => basename(file, ".js"));
  return [...skills, ...agents, ...workflows].map((name) => `${plugin}:${name}`);
}

function* textFiles(dir) {
  for (const entry of readdirSync(dir)) {
    if (SKIPPED_DIRS.has(entry)) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* textFiles(path);
    else if (/\.(md|js)$/.test(entry)) yield path;
  }
}

const known = new Set(plugins.flatMap(registeredNames));
const dangling = [];

for (const file of textFiles(repoRoot)) {
  readFileSync(file, "utf8")
    .split("\n")
    .forEach((line, index) => {
      for (const [reference] of line.matchAll(REFERENCE)) {
        if (!known.has(reference)) dangling.push(`${relative(repoRoot, file)}:${index + 1}  ${reference}`);
      }
    });
}

if (dangling.length > 0) {
  console.error(`Unknown references (registered: ${[...known].sort().join(", ")}):`);
  for (const entry of dangling) console.error(`  ${entry}`);
  process.exit(1);
}

console.log(`All ${plugins.join(", ")} references resolve (${known.size} skills, agents and workflows).`);
