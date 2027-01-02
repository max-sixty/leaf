/**
 * Prototype B (`notes/plan-mode/README.md`): while Claude plans, let it write a Leaf
 * page's own source, which is outside the project. Every other write stays with plan
 * mode, and so does leaving it.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

const call = JSON.parse(readFileSync(0, "utf8"));
const file: unknown = call.tool_input?.file_path;
if (call.permission_mode === "plan" && typeof file === "string") {
  const state = process.env.XDG_STATE_HOME || join(homedir(), ".local/state");
  const pages = join(state, "leaf/pages");
  const page = dirname(file);
  if (
    basename(file) === "index.html" &&
    existsSync(join(page, "layer.json")) &&
    realpathSync(page) === join(realpathSync(pages), basename(page)) &&
    (!existsSync(file) || realpathSync(file) === join(realpathSync(page), "index.html"))
  ) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PermissionRequest",
          decision: { behavior: "allow" },
        },
      }),
    );
  }
}
