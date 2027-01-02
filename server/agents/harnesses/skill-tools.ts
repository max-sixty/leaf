/** The commands the Leaf skill approves ahead of time, for a run nobody can approve in. */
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
