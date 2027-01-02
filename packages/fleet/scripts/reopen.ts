/**
 * Serve again the ended page that the user picked in Fleet's search.
 *
 * The Fleet page's server runs it as `reopen.ts PAGE ACTION` for each `reopen` action
 * (`runs` in `registry.json`). The page then stands in Fleet's list as any page that no
 * session holds.
 */
import { commandLine, runCommand } from "./lib/command.ts";
import { leaf } from "./lib/harnesses.ts";

const USAGE = `usage: leaf package run fleet reopen.ts PAGE ACTION

Serve the ended page that a \`reopen\` action names.

  PAGE        the Fleet page's directory
  ACTION      the id of the action
  -h, --help  show this message`;

await runCommand(async () => {
  const [fleet, action] = commandLine(USAGE, {}, 2).positionals as [string, string];
  const { detail } = leaf(["page", "events", fleet])
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .find(({ id }) => id === action);
  leaf(["server", "start", detail.page, "--lifetime", "persistent"]);
});
