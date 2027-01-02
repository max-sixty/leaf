/**
 * Leaf's answer to a permission dialog Claude Code is about to open about Leaf's own work.
 *
 * The grant in the skill's `allowed-tools` lasts for the turn that loads the skill, so in
 * manual mode, or with edits accepted, the answer to a comment would wait in a terminal
 * the user may not be at. At the first call that is plainly Leaf's own, the hook allows it
 * and gives Claude Code's session rules for the rest: `commentTools`, and the source files
 * of the pages the session holds. From then on Claude Code decides by its own rules, which
 * ask before a command reads a file outside the project, `< PATH` included. The rules last
 * as long as the session's process, so a resumed conversation or a page claimed later
 * meets one more dialog, answered the same way. The maintainer chose that a comment can
 * have Claude write a script into its page unasked.
 *
 * Claude Code suggests rules with each dialog that a rule could settle, and none where a
 * rule or a hook of the user's or their organization's asks (measured at 2.1.358), so
 * those dialogs are left to the user.
 */
import { Effect, Path } from "effect";
import { authoredRoots } from "../../records/activation";
import { canonicalPath, expandHome, REVISIONS_DIR } from "../../storage/files";
import { commentTools } from "./skill-tools";
import type { HookPayload } from "./types";

// One command in which the shell expands nothing but a leading `~/`. An unquoted word can't
// start with `=`, which zsh expands.
const PLAIN_COMMAND =
  /(?:(?:~\/)?(?:[\w@+:,./-]|'[^']*'|"(?:[^"\\$`]|\\[^\n])*")(?:[\w@%+=:,./-]|'[^']*'|"(?:[^"\\$`]|\\[^\n])*")*(?: +|$))+/y;
// What may follow one: a pipe or `&&` into the next, or the line's end, with any text the
// command is given in a quoted heredoc.
const JOINED = /(?:\||&&) */y;
const ENDED = /(?:<<'(\w+)' *\n(?:(?!\1(?:\n|$)).*\n)*\1\n*)?$/y;
// A `jq` or `head` that can read only what is piped to it. Claude Code runs these unasked,
// so they get no rule, which would also let `jq` print a file or the environment.
const PIPE_READER =
  /^(?:jq(?: +-[acCejMnrRsS]+)* +(?:'[^']*'|[.\w]+)|head(?: +-[cn]? *\d+)?) *$/;
const JQ_READS_MORE = /\b(?:env|ENV|import|include|modulemeta)\b/;

/** The commands `line` runs, or none where the shell would do anything besides. */
const plainCommands = (line: string): ReadonlyArray<string> => {
  const commands: Array<string> = [];
  let at = 0;
  const take = (pattern: RegExp) => {
    pattern.lastIndex = at;
    const [found] = pattern.exec(line) ?? [];
    at += found?.length ?? 0;
    return found;
  };
  do {
    const command = take(PLAIN_COMMAND);
    if (command === undefined) return [];
    commands.push(command);
  } while (take(JOINED) !== undefined);
  return take(ENDED) === undefined ? [] : commands;
};

/** What the hook prints to allow the call `payload` asks about, for a session holding
 * `pages`, or undefined where the user is to answer. */
export const permissionAnswer = Effect.fn("permissionAnswer")(function* (
  payload: HookPayload,
  pages: ReadonlyArray<string>,
) {
  const suggested = payload["permission_suggestions"];
  if (!Array.isArray(suggested) || suggested.length === 0) return undefined;
  // The other modes ask only about what they mean the user to settle.
  if (!["default", "acceptEdits"].includes(String(payload["permission_mode"])))
    return undefined;

  const pathService = yield* Path.Path;
  const rules = (yield* commentTools).map((tool) => {
    const [, toolName, ruleContent] = /^(\w+)\((.*)\)$/.exec(tool)!;
    return { toolName: toolName!, ruleContent: ruleContent! };
  });
  // What Claude reads before it edits a page: the live revision, and the page's sources.
  const files = pages.map((page) => ({
    ...authoredRoots(page, pathService),
    revisions: pathService.join(page, REVISIONS_DIR),
  }));

  const { command, dangerouslyDisableSandbox, file_path } = payload.tool_input ?? {};
  let own = false;
  if (payload.tool_name === "Bash" && typeof command === "string") {
    const commands = plainCommands(command.trimStart());
    own =
      !dangerouslyDisableSandbox &&
      commands[0]?.startsWith("leaf ") === true &&
      commands.every(
        (words) =>
          (PIPE_READER.test(words) && !JQ_READS_MORE.test(words)) ||
          rules.some(({ toolName, ruleContent: rule }) =>
            toolName === "Bash" && rule.endsWith(":*")
              ? `${words} `.startsWith(`${rule.slice(0, -2)} `)
              : words.trimEnd() === rule,
          ),
      );
  } else if (
    ["Read", "Edit", "Write"].includes(payload.tool_name ?? "") &&
    typeof file_path === "string"
  ) {
    const file = yield* canonicalPath(file_path);
    own = files.some(
      ({ source, companions, revisions }) =>
        file === source ||
        file.startsWith(companions + pathService.sep) ||
        (payload.tool_name === "Read" && file.startsWith(revisions + pathService.sep)),
    );
    // The skill's own files, which Claude reads again after `/clear`, and its pictures.
    for (const { toolName, ruleContent } of rules) {
      if (toolName !== "Read" || payload.tool_name !== "Read") continue;
      const listed = ruleContent.replace(/^\/\//, "/").replace(/\*\*$/, "");
      const folder = yield* canonicalPath(expandHome(listed, pathService));
      own ||= file.startsWith(folder + pathService.sep);
    }
  }
  if (!own) return undefined;

  for (const { source, companions, revisions } of files) {
    // A rule would read these in the page's path as a pattern.
    if (/[*?[\]!\\]/.test(source)) continue;
    for (const ruleContent of [`/${source}`, `/${companions}/**`]) {
      // An `Edit` rule covers every tool that writes a file.
      for (const toolName of ["Read", "Edit"]) rules.push({ toolName, ruleContent });
    }
    rules.push({ toolName: "Read", ruleContent: `/${revisions}/**` });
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
