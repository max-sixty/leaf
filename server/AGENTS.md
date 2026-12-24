# The TypeScript server side

`server/` holds Leaf's TypeScript server code built with Effect v4 (`effect@4.2.1`) on
Bun (`@effect/platform-bun@4.2.1`). `notes/effect-server-transition.md` tracks the
staged migration from `src/leaf/`.

`platform/` holds the low-level OS and CLI adapters: POSIX `flock(2)` and leases,
process inspection, signal teardown, and `effect/cli` refusal presentation.

## Conventions

- Follow `node_modules/effect/AGENTS.md` and `node_modules/effect/ai-docs/` for Effect
  4.2.1 (`Layer.effect` rather than removed v3 `Layer.scoped`, colocated
  `static readonly layer` on `Context.Service` classes, and plain TypeScript functions
  for pure domain calculations).
- Keep `node:*` imports and raw POSIX/FFI operations inside `server/platform/`;
  `server/tsconfig.json` enforces `@effect/tsgo` diagnostics (`nodeBuiltinImport`,
  `globalDate`, `globalTimers`, `processEnv`, `runEffectInsideEffect`) across the rest
  of `server/`.
- Verify changes with `pnpm run check:server` (Node) and `pnpm run test:server` (Bun).
