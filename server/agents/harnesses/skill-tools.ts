/** The commands the Leaf skill approves ahead of time. */
import { Effect, FileSystem, Path } from "effect";
import { FAILSAFE_SCHEMA, load } from "js-yaml";
import { pluginRoot } from "../../storage/files";

/** What the shipped skill's `allowed-tools` lists, as Claude Code's `--allowedTools` takes it. */
export const skillTools = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const skill = pathService.join(yield* pluginRoot(), "skills", "leaf");
  const text = yield* fs.readFileString(pathService.join(skill, "SKILL.md"));
  const front = load(text.split(/^---$/m)[1]!, { schema: FAILSAFE_SCHEMA }) as {
    readonly "allowed-tools": ReadonlyArray<string>;
  };
  return front["allowed-tools"].map((tool) =>
    tool.replace("${CLAUDE_SKILL_DIR}", skill),
  );
});

/**
 * Of those, what a comment on a page may have Claude run with nobody asked. It leaves out
 * `leaf page init`, whose `--package` copies folders in by a path, and the commands that
 * take a page over or change where one is served, since the maintainer chose that a comment
 * may change the session's own page. A page that takes comments is claimed and served.
 */
const ASKED = ["leaf page init", "leaf page claim", "leaf server"];
export const commentTools = skillTools.pipe(
  Effect.map((tools) =>
    tools.filter(
      (tool) =>
        !ASKED.some((command) => tool.startsWith(`Bash(${command}`)) ||
        tool.endsWith("--help)"),
    ),
  ),
);
