// The screenshots of a change of interface, for the side panel.

import { spawnSync } from "node:child_process";
import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";

const SIZES = { mobile: "Móvil", tablet: "Tableta", desktop: "Escritorio" };
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Width and height in pixels, or null if it is not a PNG: the panel only draws those. */
function pngSize(path) {
  const start = Buffer.alloc(24);
  const file = openSync(path, "r");
  try {
    readSync(file, start, 0, start.length, 0);
  } finally {
    closeSync(file);
  }
  return start.subarray(0, 8).equals(PNG) ? { width: start.readUInt32BE(16), height: start.readUInt32BE(20) } : null;
}

/** Checks a screenshot sent by a skill and adds what the panel needs to draw it. */
export function parseShot({ label, size, path } = {}) {
  if (typeof label !== "string" || !label) throw new Error("a shot needs a label");
  if (!Object.hasOwn(SIZES, size)) throw new Error(`the size of a shot must be ${Object.keys(SIZES).join(", ")}`);
  if (typeof path !== "string" || !isAbsolute(path) || !/\.(png|jpe?g|webp)$/i.test(path)) throw new Error("a shot needs the absolute path of an image");
  if (!existsSync(path)) throw new Error(`the shot "${label}" does not exist`);
  const { size: bytes, mtimeMs } = statSync(path);
  // The date tells that the same file has a new picture.
  return { label, size: SIZES[size], path, bytes, version: mtimeMs, ...pngSize(path) };
}

/** Opens screenshots in the image viewer of the system. */
export function openShots(shots) {
  const paths = shots.map((shot) => shot.path).filter((path) => existsSync(path));
  if (paths.length === 0) throw new Error("the screenshot is no longer there");
  const command = process.env.FACTORY_OPENER ?? (process.platform === "darwin" ? "open" : "xdg-open");
  // xdg-open takes one file; open shows several in the same window.
  const { status, error } = spawnSync(command, command === "xdg-open" ? paths.slice(0, 1) : paths, { stdio: "ignore", timeout: 10_000 });
  if (error) throw error;
  if (status !== 0) throw new Error(`${command} exited with ${status}`);
}
