import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const lib = new URL("../scripts/lib/notify.mjs", import.meta.url).href;

/** Sends a notification with only these programs in PATH, and gives back what each one got. */
function send(programs, ...args) {
  const home = mkdtempSync(join(tmpdir(), "factory-notify-"));
  const bin = join(home, "it's a bin");
  mkdirSync(bin);
  for (const [name, exit] of Object.entries(programs)) {
    writeFileSync(join(bin, name), `#!${process.execPath}\nrequire("node:fs").appendFileSync(${JSON.stringify(join(home, name))}, JSON.stringify(process.argv.slice(2)) + "\\n"); process.exit(${exit});`);
    chmodSync(join(bin, name), 0o755);
  }
  const { status, stderr } = spawnSync(process.execPath, ["--input-type=module", "-e", `import { notify } from ${JSON.stringify(lib)}; notify(...${JSON.stringify(args)});`], { encoding: "utf8", env: { PATH: bin } });
  assert.equal(status, 0, stderr);
  return (name) => (existsSync(join(home, name)) ? readFileSync(join(home, name), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
}

test("a click brings Herdr to the front and shows the session, with almost no PATH", () => {
  const sent = send({ "terminal-notifier": 0, osascript: 0, "herdr-app": 0 }, "#1 te necesita", "[x] $(touch hacked)", { terminal: "t'7" });
  assert.deepEqual(sent("osascript"), []);
  const [args] = sent("terminal-notifier");
  assert.deepEqual(args.slice(0, 7), ["-title", "\\#1 te necesita", "-message", "\\[x] $(touch hacked)", "-activate", "dev.herdr.app", "-execute"]);
  assert.equal(args[7].includes("hacked"), false);
  // terminal-notifier drops the first backslash and runs the rest like this
  const click = spawnSync("/bin/sh", ["-c", args[7].slice(1)], { encoding: "utf8", env: {} });
  assert.equal(click.status, 0, click.stderr);
  assert.deepEqual(sent("herdr-app"), [["do", "agent.focus", '{"terminal":"t\'7"}']]);
});

test("without a session a click only shows Herdr, and with a link it opens it", () => {
  const extra = (target) => send({ "terminal-notifier": 0 }, "a", "b", target)("terminal-notifier")[0].slice(4);
  assert.deepEqual(extra({}), ["-activate", "dev.herdr.app"]);
  assert.deepEqual(extra({ url: "https://github.com/acme/app/pull/1" }), ["-open", "https://github.com/acme/app/pull/1"]);
});

test("nothing is lost if terminal-notifier is missing or has no permission", () => {
  for (const programs of [{ osascript: 0 }, { osascript: 0, "terminal-notifier": 3 }]) {
    assert.deepEqual(send(programs, "Título", "Texto", {})("osascript").map((args) => args.slice(-2)), [["Título", "Texto"]]);
  }
});
