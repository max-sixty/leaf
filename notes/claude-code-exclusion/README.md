# Claude Code's own exclusion in place of Leaf's sandbox helper

Measured on Linux in January 2027, with Claude Code 2.1.358. This branch removes the helper.

**Why the helper is there.** A sandboxed command can't write Leaf's records, start a page
server that outlives it, or open a browser. The helper
(`server/agents/bridge.ts`, #2896) needs no settings, only a network prompt. It has needed
repairs since, such as #5982, #12853, #13335 and #13359.

**What each way asks of the person, and can't do**

|         | Helper                                                                         | Exclusion                                                                                                         |
| ------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| They do | Allow "all ports of 127.0.0.1", once a session                                 | Type `/sandbox exclude leaf *`, once a project, or edit `~/.claude/settings.json` once                            |
| Covers  | Every spelling of a `leaf` command                                             | Only a Bash call holding `leaf` commands alone, in every permission mode and after `claude -c`                    |
| Opens   | Every local server, to every sandboxed command, and the helper's own route out | Nothing but those `leaf` calls                                                                                    |
| Can't   | Work where a company blocks local addresses                                    | Cover a `cd`, pipe, variable, `$(…)`, file redirect, loop or heredoc; stop the permission prompts for those calls |

The page server and browser run with the person's own access either way. With
`allowUnsandboxedCommands: false` the exclusion still works, and Claude gave the exact
words to type at the first refusal (one run). A plugin's `settings.json` can't set it.
Leaf shouldn't set it by another route, since the choice is the person's or their company's.

**Counts.** Of 70 `leaf` calls as Claude first writes them, the exclusion covers 15. After
Claude had read the refusal, it covered 73 of 105. The same job, six times each way, half
Sonnet and half Opus:

|                                           | Helper                    | Exclusion                          |
| ----------------------------------------- | ------------------------- | ---------------------------------- |
| Pages built, comments answered            | 6 of 6                    | 6 of 6                             |
| Prompts in default mode, three runs       | 32, and 3 network notices | 39, and 2 typed `/sandbox exclude` |
| Prompts in auto mode, three runs          | 0                         | 0                                  |
| Commands the sandbox failed               | 12                        | 12                                 |
| Median time to first page                 | 96 s                      | 89 s                               |
| Chosen by three blind judges, 18 readings | 14                        | 4                                  |

The helper's weak point is its first contact: all three default-mode runs stopped until the
person answered a notice that doesn't mention Leaf. The exclusion's is what it misses. For
example, piped through `jq`, `leaf page list` reports a live session as ended, and
`leaf page check` skips the browser with only a warning.

**Choice: keep the helper,** and make its first notice say what it is for. People fare
slightly better with it, and the exclusion covers about one natural command in five. Take
this branch if a narrower opening and about 900 fewer lines of code, and as many of tests,
matter more than those extra prompts.

**To try on macOS**, whose sandbox differs. From this branch's checkout:

```
LEAF=$PWD; mkdir -p /tmp/leaf-try && cd /tmp/leaf-try && claude --plugin-dir "$LEAF"
```

Turn on `/sandbox`, type `/sandbox exclude leaf *`, and ask Claude to run each line as its
own Bash call, without `dangerouslyDisableSandbox`:

```
leaf page init plan
echo '<!doctype html><html lang="en"><head><title>Try</title></head><body><main><h1>Try</h1></main></body></html>' > plan/index.html
leaf server start plan
leaf page check plan
leaf page list
leaf page list | jq '.pages[].session_alive'
cd . && leaf server start plan
```

On Linux every line worked but the last two: the sandbox made one say `false` and refused
the other. Then, from a shell in the checkout:

```
dev/leaf-dev journey run claude-code --sandbox
bun --bun node_modules/vitest/vitest.mjs run --config .config/vitest.server.config.ts server/agents/claims-contracts.test.ts server/commands/package.test.ts
```
