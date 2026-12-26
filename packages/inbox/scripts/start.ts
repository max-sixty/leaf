/**
 * Initialize (when absent) and persistently serve a standalone Decision Inbox page
 * on this machine. Unlike Fleet, no agent session is required to run an Inbox.
 *
 * Run through `leaf package run inbox start.ts [--port PORT] [--host NAME] [--page DIR]
 * [--layout queue|split]`. Prints `leaf server start`'s JSON output (including the keyed
 * URL).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const USAGE = `usage: leaf package run inbox start.ts [--page DIR] [--port PORT] [--host NAME] [--layout queue|split]

Initialize (when absent) and persistently serve a Decision Inbox page.

  --page DIR            page directory (default: $XDG_STATE_HOME/leaf/pages/inbox)
  --port PORT           TCP port to bind (forwarded to \`leaf server start\`)
  --host NAME           public hostname for links (forwarded to \`leaf server start\`)
  --layout queue|split  initial inbox layout (default: queue)
  -h, --help            show this message`;

const stubHtml = (layout: string) => `\
<!doctype html>
<html lang="en" class="inbox-page">
  <head>
    <meta charset="utf-8" />
    <title>Decision Inbox</title>
    <meta name="description" content="Open decisions across Leaf pages on this machine." />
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
      <lf-inbox id="inbox" layout="${layout}">
        <lf-leaf-icon id="inbox-leaf-icon"></lf-leaf-icon>
      </lf-inbox>
    </main>
  </body>
</html>
`;

function readArguments() {
  const { values } = parseArgs({
    options: {
      page: { type: "string" },
      port: { type: "string" },
      host: { type: "string" },
      layout: { type: "string", default: "queue" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.port !== undefined && !/^\d+$/.test(values.port))
    throw new Error(`--port takes a number, not '${values.port}'`);
  if (!["queue", "split"].includes(values.layout))
    throw new Error(`--layout takes queue or split, not '${values.layout}'`);
  return values;
}

function main(): number {
  let args;
  try {
    args = readArguments();
  } catch (error) {
    console.error(`${USAGE}\n\n${(error as Error).message}`);
    return 2;
  }
  if (args.help) {
    console.log(USAGE);
    return 0;
  }
  const leaf = process.env["LEAF_BIN"]!;
  const state = process.env["XDG_STATE_HOME"] || join(homedir(), ".local", "state");
  const page = (args.page ?? join(state, "leaf", "pages", "inbox")).replace(
    /^~(?=\/|$)/,
    homedir,
  );
  const index = join(page, "index.html");

  if (existsSync(index) && !readFileSync(index, "utf8").includes("<lf-inbox")) {
    console.error(
      `Refusing to overwrite ${index}: existing page does not contain \`<lf-inbox>\`. ` +
        "Pass --page DIR to use a different directory.",
    );
    return 1;
  }

  const packages = existsSync(join(page, "layer.json"))
    ? []
    : ["--package", "ui", "--package", "inbox"];
  const init = Bun.spawnSync([leaf, "page", "init", ...packages, page], {
    stderr: "pipe",
  });
  if (init.exitCode !== 0) {
    process.stdout.write(init.stdout);
    process.stderr.write(init.stderr);
    return init.exitCode ?? 1;
  }

  if (!existsSync(index)) writeFileSync(index, stubHtml(args.layout));

  const served = Bun.spawnSync(
    [
      ...[leaf, "server", "start", page, "--lifetime", "persistent"],
      ...(args.port === undefined ? [] : ["--port", args.port]),
      ...(args.host === undefined ? [] : ["--host", args.host]),
    ],
    { stdin: "inherit", stdout: "inherit", stderr: "inherit" },
  );
  return served.exitCode ?? 1;
}

process.exitCode = main();
