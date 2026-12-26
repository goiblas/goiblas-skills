// Dollars per million tokens of each model. The retro looks them up and saves them.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { dataDir } from "./paths.mjs";

export const pricesPath = () => join(dataDir(), "prices.json");

export const readPrices = () => (existsSync(pricesPath()) ? JSON.parse(readFileSync(pricesPath(), "utf8")) : null);
