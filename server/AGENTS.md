# The TypeScript server side

`server/` holds Leaf's TypeScript server code built with Effect v4 (`effect@4.2.1`) on
Bun (`@effect/platform-bun@4.2.1`). `notes/effect-server-transition.md` tracks the
staged migration from `src/leaf/`.

- `platform/`: narrow OS and CLI adapters Effect/Bun do not expose — POSIX `flock(2)`
  and leases, process inspection, signal teardown, `EPIPE`-safe fd writing and
  stdout/stderr separation, refusals, and `effect/cli` refusal presentation.
- `storage/`: plugin root discovery, canonical page resolution, Leaf-owned symlink
  checks, machine `StateHome`, and `@<since>` record readers.
- `records/`: event-log and observation-log parsing, JSONL formatting,
  `FileSystem.File`-backed incremental tail reading, pure domain folds (standing,
  threads, state projection, questions, tasks, goals, workflows, canonical activity,
  recorded facts), pure event admission with colocated refusal findings, and locked
  `PageTransaction`.
- `source/`: Draft 2020-12 JSON Schema validation (`@cfworker/json-schema`), pure layer
  registry composition and validation, package snapshot reading, page vocabulary
  resolution, pure-JS HTML/CSS/JS/passage source readers (`parse5`, `@csstools/*`,
  `acorn`, `markdown-it`), composed layer stylesheet assembly, and page inspection.
- `agents/`: Codex stdio MCP server (`leaf mcp`), plus claims, session lifecycle, and
  harness readers.
- `commands/`: CLI subcommands (`leaf page events`, `leaf page inspect`,
  `leaf page observations`, `leaf page list`, `leaf page reference`), wired in
  `server/main.ts`.

## Conventions

- Build a command with `resultCommand`, or `linesCommand` where it prints a JSON object a
  line, from the `Schema` of what it prints (`platform/command-result.ts`). The compiler
  then holds the handler to that schema, and `--help` shows an agent the fields to
  filter on.
- Follow `node_modules/effect/AGENTS.md` and `node_modules/effect/ai-docs/` for Effect
  4.2.1 (`Layer.effect` rather than removed v3 `Layer.scoped`, colocated
  `static readonly layer` on `Context.Service` classes, and plain TypeScript functions
  for pure domain calculations).
- Use Effect's `FileSystem`, `Path`, `Stream`, and `Equal` directly instead of wrapping
  `node:fs` in a service facade. Keep `node:*` imports and raw POSIX/FFI operations
  strictly to narrow helpers inside `server/platform/`; `server/tsconfig.json` enforces
  `@effect/tsgo` diagnostics (`nodeBuiltinImport`, `globalDate`, `globalTimers`,
  `processEnv`, `runEffectInsideEffect`) across the rest of `server/`.
- Verify changes with `pnpm run check:server` (Node) and `pnpm run test:server` (Bun).
