# The TypeScript server side

`server/` holds Leaf's TypeScript server and CLI built with Effect v4 (`effect@4.2.1`)
on Bun (`@effect/platform-bun@4.2.1`). `notes/effect-server-transition.md` tracks the
staged migration from `src/leaf/`.

## Domain layout

Organize modules by domain owner rather than mirroring `src/leaf/`'s package layout:

- `platform/` — POSIX FFI, file locks, process inspection, signal lifecycle, and CLI
  presentation.
- `storage/` — state home, atomic file replacement, typed `@<since>` records,
  transactions, and file watching.
- `source/` — kernel registry, source parsing, and layer composition.
- `records/` — event parsing, admission, and pure domain folds.
- `agents/` — sessions, claims, harnesses, MCP server, and delivery.
- `serving/` — HTTP/SSE server and page runtime delivery.
- `pages/` — hosting, vendoring, export, and render checks.
- `commands/` — CLI entrypoints built on `effect/cli`.

## Conventions

- Follow `node_modules/effect/AGENTS.md` and `node_modules/effect/ai-docs/` for Effect
  4.2.1 (for example, `Layer.effect` rather than removed v3 `Layer.scoped`, colocated
  `static readonly layer` on `Context.Service` classes, and plain TypeScript functions
  for pure domain calculations).
- Keep `node:*` imports and raw POSIX/FFI operations inside `server/platform/`;
  `server/tsconfig.json` enforces `@effect/tsgo` diagnostics (`nodeBuiltinImport`,
  `globalDate`, `globalTimers`, `processEnv`, `runEffectInsideEffect`) across the rest
  of `server/`.
- Verify changes with `pnpm run check:server` (Node) and `pnpm run test:server` (Bun).
