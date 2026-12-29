// Puts the «Te esperan» block in the sidebar of the Herdr app, and takes it away.
//
// The layouts that come with Herdr are replaced on every start, so the block goes in a copy of the
// main one, or in the user's own layout if that is the one they use.

import { cpSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { app, checkMod } from "./herdr.mjs";

const MOD = "factory-waiting";
const COPY = "factory"; // the copy of the main layout
const SHIPPED = ["main", "terminals", "win98"];
const HEADER = 30;

const source = fileURLToPath(new URL(`../../herdr/${MOD}`, import.meta.url));
const appHome = () => process.env.HERDR_APP_HOME || join(homedir(), ".config", "herdr-app");
const modPath = () => join(appHome(), "mods", MOD);
const layoutPath = (name) => join(appHome(), "layouts", `${name}.json`);

const readLayout = (name) => JSON.parse(readFileSync(layoutPath(name), "utf8"));
function writeLayout(name, layout) {
  // Herdr reads it at any moment: it has to find it whole.
  writeFileSync(`${layoutPath(name)}.tmp`, `${JSON.stringify(layout, null, 2)}\n`);
  renameSync(`${layoutPath(name)}.tmp`, layoutPath(name));
}

const copyMod = () => cpSync(source, modPath(), { recursive: true });

/** Adds the block over the agents, or under the spaces. Returns false if the layout has no place for it. */
export function addBlock(node) {
  if (hasBlock(node)) return true;
  if (!Array.isArray(node.children)) return false;
  if (node.type === "column") {
    const agents = node.children.findIndex(({ id }) => id === "agents");
    const spaces = node.children.findIndex(({ id }) => id === "spaces");
    const at = agents >= 0 ? agents : spaces + 1;
    if (at > 0 || agents === 0) {
      node.children.splice(at, 0, { id: MOD, type: "block", size: { px: HEADER }, min: HEADER, content: { mod: MOD } });
      return true;
    }
  }
  return node.children.some(addBlock);
}

const hasBlock = (node) => node.id === MOD || (node.children ?? []).some(hasBlock);

/** Returns whether it was there. */
export function removeBlock(node) {
  if (!hasBlock(node)) return false;
  node.children = node.children.filter(({ id }) => id !== MOD);
  node.children.forEach(removeBlock);
  return true;
}

/** Returns the layout that has the block now. */
export function installMod() {
  const current = app("status").layout;
  if (SHIPPED.includes(current) && current !== "main") throw new Error(`el diseño "${current}" de Herdr no tiene barra lateral: cambia al principal y repítelo`);
  copyMod();
  checkMod(modPath());
  const name = current === "main" ? COPY : current;
  // Cloning also shows the copy.
  if (!existsSync(layoutPath(name))) app("do", "layout.clone", JSON.stringify({ name: "main", as: name }));
  const layout = readLayout(name);
  if (!addBlock(layout)) throw new Error(`el diseño "${name}" no tiene una columna con los espacios o los agentes: añade ahí un bloque "${MOD}"`);
  writeLayout(name, layout);
  if (name !== app("status").layout) app("do", "layout.switch", JSON.stringify({ name }));
  return name;
}

/** Takes the block out of every layout. The layouts stay: they can have changes of the user. */
export function uninstallMod() {
  if (app("status").layout === COPY) app("do", "layout.switch", JSON.stringify({ name: "main" }));
  for (const file of readdirSync(join(appHome(), "layouts")).filter((name) => name.endsWith(".json"))) {
    const name = file.slice(0, -".json".length);
    if (SHIPPED.includes(name)) continue;
    const layout = readLayout(name);
    if (removeBlock(layout)) writeLayout(name, layout);
  }
  rmSync(modPath(), { recursive: true, force: true });
}

/** An update of the plugin does not reach the copy that Herdr has. */
export function refreshMod() {
  if (!existsSync(modPath())) return;
  const isOld = readdirSync(source).some((file) => {
    const copy = join(modPath(), file);
    return !existsSync(copy) || readFileSync(copy, "utf8") !== readFileSync(join(source, file), "utf8");
  });
  if (isOld) copyMod();
}
