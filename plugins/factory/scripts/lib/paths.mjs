import { homedir } from "node:os";
import { join } from "node:path";

// In the user's home and not in ${CLAUDE_PLUGIN_DATA}, which is deleted on uninstall.
export function dataDir() {
  return process.env.FACTORY_HOME || join(homedir(), ".goiblas-factory");
}
