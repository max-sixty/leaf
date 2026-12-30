# The server

`server/` holds Leaf's server, its `leaf` commands and its harness hooks, in TypeScript
built with Effect v4 (pinned in `package.json`) on Bun.

- `platform/`: narrow OS and CLI adapters Effect/Bun do not expose — POSIX `flock(2)`
  and leases, process inspection, signal teardown, `EPIPE`-safe fd writing and
  stdout/stderr separation, JSONL line formatting, plugin root discovery
  (`plugin-root.ts`), refusals, and `effect/cli` refusal presentation.
- `storage/`: canonical page resolution, Leaf-owned symlink checks, machine
  `StateHome`, persisted JSON record codecs, and the shipped files a server holds in
  memory (`loaded-copy.ts`).
- `records/`: event-log and observation-log parsing, `FileSystem.File`-backed
  incremental tail reading, pure domain folds (standing, threads, state projection,
  questions, tasks, goals, workflows, canonical activity, recorded facts), pure event
  admission, static source checks, revision activation, and locked `PageTransaction`.
- `source/`: Draft 2020-12 JSON Schema validation (`@cfworker/json-schema`), pure layer
  registry composition and validation, package snapshot reading, page vocabulary
  resolution, pure-JS HTML/CSS/JS/passage source readers (`parse5`, `@csstools/*`,
  `acorn`, `markdown-it`), composed layer stylesheet assembly, and page inspection.
- `serving/`: the HTTP server and its routes, the state it serves, a page's service
  record, the host access key, and network-binding resolution.
- `pages/`: what a command does to a whole page: starting its server, making and
  renewing it, checking and exporting it.
- `agents/`: Codex stdio MCP server (`leaf mcp`), unified session lifecycle/state,
  flat claims, harness runtimes, presence, delivery, turn-end checks, wake, threads,
  inference adapters, and the HTTP/NDJSON sandbox bridge.
- `render/`: the Playwright browser render check, page-code gate,
  screenshots, widget quality, drawing-comment pictures, and on-demand visual reads
  (wired into `page check`, `page try`, `package check --render`, `page render-drawing`,
  `page export`, and isolated `page _read` child processes for handoff render passes).
- `commands/`: CLI subcommands wired in `server/main.ts`. Each parses its arguments,
  calls the module that owns the work and prints the result.

`platform/` imports no other `server/` folder, and `storage/` only `platform/`.
`source/` and `records/` import none of `serving/`, `pages/`, `agents/`, `render/` and
`commands/`. `serving/` imports neither `render/` nor `pages/`, and `render/` doesn't
import `pages/`. Only `server/main.ts` and `commands/` import `commands/`.
`.config/dependency-cruiser.mjs` enforces these boundaries. Each module owns one
concern and states its contract in its header, so find an owner by its header and
import it directly.

## One way to do each of these

- Domain code refuses by failing with `RefusedError` (`platform/refusals.ts`) or a
  tagged error that its boundary turns into one. Only a process or transport boundary
  exits, prints or answers HTTP.
- Every event is admitted through `records/admission.ts` and appended through a
  `PageTransaction` (`records/transaction.ts`) or, where it puts a revision live,
  `records/activation.ts`.
- A check reports each finding as a `SourceFinding`, and a command prints each note as a
  `StructuredFinding` (`platform/refusals.ts`).
- Every JSON record Leaf keeps outside a page's log and revisions is declared with
  `defineRecord` (`storage/records.ts`), except `layer.json` (which carries the page
  protocol) and a page's listing (`readPageListing`).
- Ask `isSessionLive`, `isTurnOpen` and `isTurnClosed` (`agents/sessions.ts`) whether a
  session's lifecycle record has ended and whether its turn is open or closed. Ask
  `Harnesses.ownerLives` whether its lifetime owner still lives, or `Claims.isActive`
  for a page claim.
- A setting the user states once for every Leaf on the machine, such as the host new
  pages are served on, is a key of the config file `readMachineSettings` reads, since
  each harness starts Leaf from an environment of its own. A setting only one harness's
  module reads is that harness's plugin option instead, such as Claude Code's
  `userConfig`.

Leaf wakes an agent, or holds its turn, only for something the agent can end
(`agents/session-lifetime.md`, "The hook").

## What Leaf guards

Leaf keeps two things out. Words that someone else wrote, such as an issue the agent
quotes, never run as a script. And no other website, and no other account on the
machine, can reach the server. A script on a page has the user's access to Leaf, since
whoever wrote the page wrote the script, so a check that holds only against a page's own
script guards nothing: don't add one.

## Packaging

A plugin update may replace the install directory, so anything that must survive an
update belongs in the page directory or the state home. Each dependency of a bundled
package's script states a minimum version and no maximum. The host supplies Bun, at the
version `bin/leaf` checks for or later, Chrome and `jq`; Leaf never downloads a browser.

## Protocol references

Each boundary shared across modules or runtimes has its reference beside the code:

- `storage/page-storage.md`: page files and atomic state;
- `records/events.md`: what each event kind means, admission, threads, undo, edits and
  reactions;
- `source/layer-registry.md`: composition, the layer record and the page protocol;
- `agents/session-lifetime.md`: claims, watchers and service lifetime;
- `agents/agent-context.md`: every path that puts text into an agent's context, and its
  bounds;
- `source/validation.md`: where each input is validated, static and browser checks, and
  file-side passages.

`../skills/leaf/references/extending-leaf.md` owns the public package contract, and
`../browser/AGENTS.md` and `../browser/runtime/AGENTS.md` the browser's side.

A reference states what code on one side of its boundary may rely on from the other:
each shared record or event and what it means, who may write it, when a reader must
stop using it, and the orderings a change elsewhere must keep.

## Conventions

- Build a command with `resultCommand`, or `linesCommand` where it prints a JSON object
  a line, from the `Schema` of what it prints (`platform/command-result.ts`). The
  compiler then holds the handler to that schema, and `--help` shows an agent the fields
  to filter on.
- Follow `node_modules/effect/AGENTS.md` and `node_modules/effect/ai-docs/` for Effect
  v4 (`Layer.effect` rather than removed v3 `Layer.scoped`, colocated
  `static readonly layer` on `Context.Service` classes, and plain TypeScript functions
  for pure domain calculations).
- Use Effect's `FileSystem`, `Path`, `Stream`, and `Equal` directly instead of wrapping
  `node:fs` in a service facade. Keep `node:*` imports and raw POSIX/FFI operations
  strictly to narrow helpers inside `server/platform/`; `server/tsconfig.json` enforces
  `@effect/tsgo` diagnostics (`nodeBuiltinImport`, `globalDate`, `globalTimers`,
  `processEnv`, `runEffectInsideEffect`) across the rest of `server/`.
- Verify changes with `pnpm run check:server` (Node) and `pnpm run test:server [file]`
  (Bun), including the `integration` tests of what you change, since a pull request runs
  only those in the files it edits.
- Tag a test `integration` when it, or a helper it calls, starts a page server or a
  browser as a process of its own: `{ tags: ["integration"] }`, or
  `@module-tag integration` in the header of a file whose tests nearly all do. Where a
  test in one process proves the same contract, write that instead. If a test starts
  neither process, tag it only when you can't bring it under its budget
  (`tests/AGENTS.md`, "Run what the change needs").
