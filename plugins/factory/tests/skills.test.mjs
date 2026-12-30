// What the skills tell Claude to run has to exist and be accepted by the scripts.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { validateEvent } from "../scripts/lib/catalog.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const skills = readdirSync(join(root, "skills"));
const files = skills.flatMap((skill) =>
  readdirSync(join(root, "skills", skill), { withFileTypes: true }).filter((entry) => entry.isFile()).map(({ name: file }) => ({
    skill,
    name: `${skill}/${file}`,
    text: readFileSync(join(root, "skills", skill, file), "utf8"),
  })),
);
const allowed = (skill) => {
  const { text } = files.find((file) => file.name === `${skill}/SKILL.md`);
  return [...text.split("\n---\n")[0].matchAll(/^ {2}- (.+)$/gm)].map((match) => match[1]);
};

test("every event of the skills is in the catalog, with known keys", () => {
  let count = 0;
  for (const { name, text } of files) {
    for (const [, type, rest] of text.matchAll(/event\.mjs" record ([\w.]+)(.*)$/gm)) {
      if (type.endsWith(".")) continue; // a rule of allowed-tools
      const data = rest.match(/--data '(\{.*\})'/)?.[1] ?? "{}";
      assert.doesNotThrow(() => validateEvent(type, JSON.parse(data)), `${name}: ${type}`);
      count += 1;
    }
    for (const [, data] of text.matchAll(/create-task\.mjs" .*--data '(\{.*?\})'/g)) {
      assert.doesNotThrow(() => validateEvent("task.created", JSON.parse(data)), name);
    }
  }
  assert.ok(count >= 15, `only ${count} found`);
});

test("every file and script the skills name exists", () => {
  for (const { skill, name, text } of files) {
    const paths = [
      ...[...text.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([\w./-]+\.\w+)/g)].map((match) => match[1]),
      ...[...text.matchAll(/\$\{CLAUDE_SKILL_DIR\}\/([\w./-]+\.\w+)/g)].map((match) => `skills/${skill}/${match[1]}`),
    ];
    for (const path of paths) assert.ok(existsSync(join(root, path)), `${name} names ${path}`);
  }
});

test("implement can do without asking whatever the review can, because it runs it", () => {
  const own = allowed("implement");
  assert.deepEqual(allowed("review").filter((rule) => !own.includes(rule)), []);
});
