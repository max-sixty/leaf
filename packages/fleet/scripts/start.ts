/**
 * Initialize (when absent) and persistently serve a Fleet page on this machine, with an
 * agent session holding it.
 *
 * Run through `leaf package run fleet start.ts [--port PORT] [--host NAME] [--page DIR]
 * [--harness HARNESS]`. Prints `leaf server start`'s JSON output (including the keyed
 * URL) with an `agent` field added, and exits nonzero where the server or the agent
 * didn't start.
 *
 * Fleet always has an agent behind it, which answers what the user does there, such as a
 * launch from its New session dialog, so a Fleet no live session holds is a fault the
 * page shows. Once the page serves, a live session holding it is left as it is, and
 * where none does, `launch.ts` starts a session of `--harness` to claim it: Claude Code
 * by default, the one harness that starts a session in the background without taking
 * over an app's window. It starts in this command's working directory, one the user
 * already works in, since Claude Code refuses to start a background session in a
 * directory the user hasn't trusted. `agent` names the session already holding the page
 * (`held_by`), or is `launch.ts`'s result for the one started.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { launchSession } from "./launch.ts";
import {
  canonical,
  commandLine,
  expandHome,
  FleetError,
  isFile,
  misused,
  runCommand,
  stateHome,
} from "./lib/command.ts";
import { leafPages } from "./lib/harnesses.ts";

const USAGE = `usage: leaf package run fleet start.ts [--page DIR] [--port PORT] [--host NAME] [--harness HARNESS]

Initialize (when absent) and persistently serve a Fleet page.

  --page DIR         page directory (default: $XDG_STATE_HOME/leaf/pages/fleet)
  --port PORT        TCP port to bind (forwarded to \`leaf server start\`)
  --host NAME        public hostname for links (forwarded to \`leaf server start\`)
  --harness HARNESS  claude-code, codex or antigravity: the harness of the agent started
                     to hold the page when none does (default: claude-code)
  -h, --help         show this message`;

const agentPrompt = (page: string) => `\
You are the agent behind Fleet, the Leaf page at \`${page}\`, which lists this machine's \
live Leaf pages. Using the leaf skill, take the page over as its "Taking up a \
page from another session" says, read Fleet's own instructions in \
\`${join(dirname(import.meta.dir), "instructions", "author.md")}\`, \
and answer what the user does on the page as both say. Leaf wakes you with each input, \
so end your turn once the page is yours.
`;

const STUB_HTML = `\
<!doctype html>
<html lang="en" class="fleet-page">
  <head>
    <meta charset="utf-8" />
    <title>Fleet</title>
    <meta name="description" content="Live Leaf pages on this machine." />
    <style>
      main.layout-workspace {
        --lf-full-height: 1;
        display: flex;
        flex-direction: column;
        block-size: 100dvh;
        padding: 0;
        overflow: hidden;
      }
    </style>
  </head>
  <body>
    <main class="layout-workspace">
      <lf-fleet id="fleet" source="fleet-order" answers="fleet-answers" sessions="fleet-sessions">
        <lf-leaf-icon id="fleet-leaf-icon"></lf-leaf-icon>
      </lf-fleet>
    </main>
  </body>
</html>
`;

/** The live session holding `page`, or the result of starting one of `harness` to hold
 *  it. */
async function agent(harness: string, page: string) {
  let pages;
  try {
    pages = leafPages();
  } catch (error) {
    if (!(error instanceof FleetError)) throw error;
    return { ok: false, error: error.message };
  }
  const own = pages.find(
    (listed) => listed.session_alive && canonical(listed.page) === page,
  );
  if (own) return { held_by: own.claim_session };
  return launchSession(
    { prompt: agentPrompt(page), repo: process.cwd(), harness },
    page,
  );
}

await runCommand(async () => {
  const { values } = commandLine(
    USAGE,
    {
      page: { type: "string" },
      port: { type: "string" },
      host: { type: "string" },
      harness: { type: "string", default: "claude-code" },
    },
    0,
  );
  if (values.port !== undefined && !/^\d+$/.test(values.port))
    misused(USAGE, `--port takes a number, not '${values.port}'`);
  const leaf = process.env["LEAF_BIN"]!;
  const page = expandHome(values.page ?? join(stateHome(), "pages", "fleet"));
  const index = join(page, "index.html");

  if (isFile(index) && !readFileSync(index, "utf8").includes("<lf-fleet"))
    throw new FleetError(
      `Refusing to overwrite ${index}: existing page does not contain \`<lf-fleet>\`. ` +
        "Pass --page DIR to use a different directory.",
    );

  // Preserve extra packages the user added when reusing an already-initialized page.
  const packages = isFile(join(page, "layer.json"))
    ? []
    : ["--package", "ui", "--package", "fleet"];
  const init = Bun.spawnSync([leaf, "page", "init", ...packages, page], {
    stderr: "pipe",
  });
  if (init.exitCode !== 0) {
    process.stdout.write(init.stdout);
    process.stderr.write(init.stderr);
    return init.exitCode ?? 1;
  }

  if (!isFile(index)) writeFileSync(index, STUB_HTML);

  const served = Bun.spawnSync(
    [
      ...[leaf, "server", "start", page, "--lifetime", "persistent"],
      ...(values.port === undefined ? [] : ["--port", values.port]),
      ...(values.host === undefined ? [] : ["--host", values.host]),
    ],
    { stdin: "inherit", stderr: "inherit" },
  );
  if (served.exitCode !== 0) {
    process.stdout.write(served.stdout);
    return served.exitCode ?? 1;
  }
  const holding = await agent(values.harness, canonical(page));
  console.log(JSON.stringify({ ...JSON.parse(`${served.stdout}`), agent: holding }));
  return "ok" in holding && !holding.ok ? 1 : 0;
});
