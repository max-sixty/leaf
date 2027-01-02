/**
 * Leaf's answer to a permission dialog Claude Code is about to open about Leaf's own work.
 *
 * The grant in the skill's `allowed-tools` lasts for the turn that loads the skill, so in
 * manual mode, or with edits accepted, the answer to a comment would wait in a terminal
 * the user may not be at. At the first call that is plainly Leaf's own, the hook allows it
 * and gives Claude Code's session rules for the rest: what the skill lists, and the
 * source files of the pages the session holds. From then on Claude Code decides by its
 * own rules. They last as long as the session's process, so a resumed conversation or a
 * page claimed later meets one more dialog, answered the same way. The maintainer chose
 * that a comment can have Claude write a script into its page unasked.
 *
 * Claude Code suggests rules with each dialog that a rule could settle, and none where a
 * rule or a hook of the user's or their organization's asks (measured at 2.1.358), so
 * those dialogs are left to the user.
 */
import { Effect, Path } from "effect";
import { authoredRoots } from "../../records/activation";
import { canonicalPath } from "../../storage/files";
import { skillTools } from "./skill-tools";
import type { HookPayload } from "./types";

// One command in which the shell expands nothing but a leading `~/`, with any text it is
// given in a quoted heredoc. An unquoted word can't start with `=`, which zsh expands.
const PLAIN_COMMAND =
  /^(?:(?:~\/)?(?:[\w@+:,./-]|'[^']*'|"(?:[^"\\$`]|\\[^\n])*")(?:[\w@%+=:,./-]|'[^']*'|"(?:[^"\\$`]|\\[^\n])*")*(?: +|$))+(?:<<'(\w+)' *\n(?:(?!\1(?:\n|$)).*\n)*\1\n*)?$/;

/** What the hook prints to allow the call `payload` asks about, for a session holding
 * `pages`, or undefined where the user is to answer. */
export const permissionAnswer = Effect.fn("permissionAnswer")(function* (
  payload: HookPayload,
  pages: ReadonlyArray<string>,
) {
  const suggested = payload["permission_suggestions"];
  if (!Array.isArray(suggested) || suggested.length === 0) return undefined;

  const pathService = yield* Path.Path;
  const rules = (yield* skillTools).map((tool) => {
    const [, toolName, ruleContent] = /^(\w+)\((.*)\)$/.exec(tool)!;
    return { toolName: toolName!, ruleContent: ruleContent! };
  });
  const sources = pages.map((page) => authoredRoots(page, pathService));

  const { command, dangerouslyDisableSandbox, file_path } = payload.tool_input ?? {};
  let own = false;
  if (payload.tool_name === "Bash" && typeof command === "string") {
    const words = command.trimStart();
    own =
      !dangerouslyDisableSandbox &&
      words.startsWith("leaf ") &&
      PLAIN_COMMAND.test(words) &&
      rules.some(({ toolName, ruleContent: rule }) =>
        toolName === "Bash" && rule.endsWith(":*")
          ? `${words} `.startsWith(`${rule.slice(0, -2)} `)
          : words === rule,
      );
  } else if (
    ["Read", "Edit", "Write"].includes(payload.tool_name ?? "") &&
    typeof file_path === "string"
  ) {
    const file = yield* canonicalPath(file_path);
    own = sources.some(
      ({ source, companions }) =>
        file === source || file.startsWith(companions + pathService.sep),
    );
  }
  if (!own) return undefined;

  for (const { source, companions } of sources) {
    // A rule would read these in the page's path as a pattern.
    if (/[*?[\]!\\]/.test(source)) continue;
    for (const ruleContent of [`/${source}`, `/${companions}/**`]) {
      // An `Edit` rule covers every tool that writes a file.
      for (const toolName of ["Read", "Edit"]) rules.push({ toolName, ruleContent });
    }
  }
  return {
    hookSpecificOutput: {
      hookEventName: "PermissionRequest",
      decision: {
        behavior: "allow",
        updatedPermissions: [
          { type: "addRules", rules, behavior: "allow", destination: "session" },
        ],
      },
    },
  };
});
