# Effect server transition

Plan for replacing Leaf's Python server (`src/leaf/`) and hosted website server
(`worker/leaf_website/`) with TypeScript written in idiomatic Effect v4 (`effect@4.2.1`)
on Bun (`@effect/platform-bun@4.2.1`), cutting over commands incrementally on disk with
no cross-language RPC bridge, and moving the Playwright test suite to TypeScript
([#10097](https://github.com/max-sixty/leaf/issues/10097)) alongside the owners it
tests.

This note holds the goal, the core principles governing the migration, the Effect v4
and platform contracts, the aberrations and convoluted APIs found along the way, the
dependency-ordered stages, open maintainer decisions, and how the work runs. A landing
removes finished items from this file.

## Goal

Leaf's server, CLI, hooks, render checks, hosted website container, and Playwright tests
run on TypeScript, Effect v4, and Bun, without Python in the server runtime or a
Python-to-TypeScript test bridge.

- Pure domain calculations stay plain TypeScript functions. Code uses Effect for I/O,
  typed failures, services, clocks, scoped resources, concurrency, streams, HTTP, and
  CLI entrypoints.
- **Cutover invariant:** a command switches in `bin/leaf` only when its full dependency
  graph, the chosen installed payload, and its replacement CI checks are all live
  together. Each stage ships a live consumer and ports the behavioral tests of the
  owner it replaces; Python modules are deleted once their last caller moves. One-way
  Python -> finished TypeScript (`bin/leaf`) subprocess calls are allowed during the
  transition so large Python owners (such as render check) can be deleted immediately;
  TypeScript -> Python calls remain strictly banned.
- Record formats keep their current `since` numbers during the transition so Bun and
  Python processes share `events.jsonl`, `revisions/`, `@<since>` records, and kernel
  `flock(2)` locks directly on disk without an RPC layer.

## Core principles

Every stage is governed by `skills/leaf/SOUL.md` and root `AGENTS.md`, plus the
lessons from the Effect UI transition (`notes/effect-ui-transition.md`):

- **Keep Leaf's code plain and plastic (`SOUL.md`, `AGENTS.md`).** Protect user
  guarantees and active on-disk/CLI/HTTP contracts, never Python's internal shapes.
  When keeping an exact edge case or quirk costs disproportionate machinery, question
  the requirement first ("a tenth of what the requirement asks is worth half the
  code").
- **Simplicity and canonical homes.** Give each capability one owner and one API. Use
  Effect 4.2.1's own primitives (`FileSystem`, `Path`, `Stream`, `Schema`, `Equal`,
  `Scope`, `McpServer`, `ChildProcessSpawner`, `HttpApi`, `Cli`) directly rather than
  wrapping `node:*` in a facade or writing Effect-per-method shells. Enforce only
  acyclicity on `server/`, colocate `static readonly layer` on `Context.Service`
  classes, keep pure transforms as plain functions, and never land speculative modules
  ahead of their first live consumer.
- **Do not port Python bugs, aberrations, or convoluted APIs robotically.** Before
  reproducing a surprising edge case, workaround, or awkward API from `src/leaf/`,
  check whether it protects a real user or protocol guarantee or is an accidental
  artifact of Python, Click, `psutil`, `jsonschema`, or accumulated patches:
  - **Fix it directly** when it is an internal API, a bug, or a Python workaround whose
    simplification breaks no active coexistence contract or user workflow, and note the
    behavior change in the commit message (`AGENTS.md`, "Stage").
  - **Record it under "Aberrations and APIs to fix" below** when fixing it must wait
    for cutover (Python/Bun coexistence) or needs a maintainer decision (`AGENTS.md`,
    "The maintainer decides").
- **Measure removed owners, not synthetic counts.** Track **commands switched in
  `bin/leaf`** and **Python lines deleted** per stage, judging each landing by which
  Python command, dependency, or adaptation disappears and by Effect's guides
  (`node_modules/effect/AGENTS.md` and `node_modules/effect/ai-docs/`), not by a custom
  metric.
- **Trace a real user action end to end before calling an owner gone.** At each gate,
  trace a comment from browser gesture through admission, append, `/api/news`, wake,
  and redisplay, and a draft from keystroke through save and recovery, naming which
  owner decides each transition.
- **Rebuild whole owners rather than wrapping old ones.** Never wrap Python behind RPC
  or wrap imperative TypeScript classes in thin service shells.
- **Keep only the compatibility active cutover requires, and keep this note short.**
  Preserve fixed record `since` and on-disk protocol while Python and Bun coexist; drop
  Python-runtime artifacts rather than recreating them.

## Architecture and Effect v4 contracts

All `server/` code follows `node_modules/effect/AGENTS.md` and
`node_modules/effect/ai-docs/` for Effect 4.2.1. Only Leaf-specific choices and
verified 4.2.1 platform details are listed here.

### Organization and checks

- **`server/` layout:** Organize by domain owner rather than mirroring Python's eight
  packages or file layout: platform adapters (`platform/`), page storage and locking
  (`storage/`), source parsing and registry (`source/`), log, admission and pure domain
  folds (`records/`), sessions, claims, harnesses and agent delivery (`agents/`),
  HTTP/SSE serving (`serving/`), hosting and vendoring (`pages/`), Playwright render
  check and export (`render/`), and CLI entrypoints (`commands/`). Keep
  `worker/server/` beside `worker/src/`.
- **No `shared/` root:** `browser/runtime/lib/` already holds stateless web modules
  that `build/browser/build.mjs` serves and `build/typescript.mjs` compiles. `server/`
  imports pure modules directly from `browser/runtime/lib/` (starting with `rank.ts`),
  and other genuinely identical pure logic moves there only when both runtimes consume
  the same inputs. Do not move DOM-dependent or `/vendor/`-dependent modules
  (`markdown.ts`, `quote-search.ts`, `exhibit`, `name`), and keep behavioral parity
  fixtures like `gesture_cases.json` where browser prediction and server reading differ
  by design.
- **Compiler, lint, and test checks:** Enable `@effect/tsgo` built-in rules
  (`globalDate`, `nodeBuiltinImport`, `globalTimers`, `processEnv`,
  `runEffectInsideEffect`) as errors in `server/tsconfig.json`, exempting
  `server/platform/` from `nodeBuiltinImport` where `FileLock` opens raw POSIX
  descriptors via `node:fs`. Enforce acyclic imports via `dependency-cruiser` / `knip`.
  Add no blanket module-mutation lint unless an uncontrolled owner survives Gate 0. Run
  `server/` tests on Bun (`bun --bun node_modules/vitest/vitest.mjs`) so `bun:ffi`
  tests run in the production runtime.

### Effect 4.2.1 and Bun platform contracts

- **Runtime entrypoints and signals:** `BunRuntime.runMain` handles only `SIGINT` and
  `SIGTERM`, while Leaf also unwinds leases on `SIGHUP` (`leases.release_on_termination`,
  `server_lifetime.exit_serving_on_signals`). Build Leaf's entrypoint with
  `Runtime.makeRunMain` covering `SIGINT`, `SIGTERM`, and `SIGHUP`.
- **Layers, fibers, and retention:** Effect 4.2.1 has no `Layer.scoped`; `Layer.effect`
  handles `Scope` directly. Background services fork their loops with
  `Effect.forkScoped` inside `Layer.effectDiscard` so layer construction completes
  immediately. Let page scopes, `Cache`, and `RcMap` match what each actual consumer
  needs rather than reproducing Python's capacity-8 weakref cache upfront.
- **POSIX `FileLock`:** `FileSystem.File` has no raw descriptor for `flock(2)`, so
  `server/platform/` provides a narrow `bun:ffi` `flock(2)` adapter (capturing `errno`
  immediately at the FFI boundary for Darwin vs Linux values). Because
  `Effect.acquireRelease` runs acquisition uninterruptibly by default, each attempt
  opens its descriptor inside a child `Scope` via `Effect.acquireRelease`, waits
  interruptibly on `LOCK_EX | LOCK_NB` contention using `Schedule.spaced`, verifies
  `stillNamed`, transfers the child scope to the caller's `Scope`, and closes the child
  scope on error or interruption so cancellation never blocks. Separate the two release
  constructors in types: ordinary locks call
  `flock(LOCK_UN)` before `close()` (preventing forked children from holding a released
  lock until `exec`), while start-handoff locks only `close()` in the parent so the
  child's lock stays held. Never create `events.jsonl` on lock acquisition. Start
  without an in-process `Semaphore` because independent opens already arbitrate through
  the kernel.
- **Detached child handoff:** `src/leaf/base/detached.py` uses a one-way answer pipe
  and inherited lock descriptor (`--starter ANSWER LOCK`). Implement this directly with
  Effect's `ChildProcess.make` (`detached: true`, numeric `additionalFds` for the
  answer pipe and lock FD, and `handle.unref`). Do not clear `FD_CLOEXEC` globally in
  the parent, and never bind variadic C `fcntl(fd, F_SETFD, FD_CLOEXEC)` as a fixed
  3-int `bun:ffi` signature (on Apple Silicon arm64 that ABI mismatch silently left
  `0/200` pipes with `FD_CLOEXEC` unset; use an ABI-correct non-variadic binding or
  `pipe2` on Linux and assert `F_GETFD` directly). Verify child answer, child refusal,
  child crash before answering, and starter deadline (`StillStarting`, where the child
  still finishes and releases the lock) on both macOS and Linux.
- **`ProcessInfo`:** Must supply `pidAlive` (distinguishing macOS Seatbelt `EPERM` on
  this user's PID from another user's recycled PID), parentage, executable identity,
  and `argv` (needed by `codex.CodexHarness.owner` and
  `claude_code.ClaudeCodeHarness.watches_between_turns`). Verify macOS
  (`libproc` + `sysctl(KERN_PROCARGS2)` or an existing binding) inside the Seatbelt
  sandbox alongside Linux `/proc`.
- **File watching:** Use Effect's `FileSystem.watch` directly (merging with
  `Stream.tick("1 second")` where a bounded fallback handles Linux rename-over-file and
  macOS `fseventsd` silent drops). Never wrap `node:fs` in an Effect-per-method
  `PosixFs` facade: use Effect's `FileSystem`, `Path`, `Stream`, and `Equal` directly
  outside `server/platform/`, keeping `server/platform/` strictly to the narrow
  syscalls and Bun quirks Effect does not expose. Introduce a richer page-input watch
  layer only when a live consumer (such as Stage 3 serving) needs it.
- **Schemas and validation:**
  - Keep `browser/runtime/kernel-registry.json` as the single source of `$events.kinds`
    and `$events.protocol`; never drop unrecognized event kinds or fields when reading
    `events.jsonl`.
  - Keep `src/leaf/serving/served_state/state.schema.json` and its generated type until
    its consumers (`tests/interact_support.py:_served_state_validator` and
    `dev/leaf_dev/docs.py:served_entries`) move, or replace it with one Effect `Schema`
    that yields both the TypeScript type and the JSON Schema for validation and Data
    Structures docs.
  - Declare persisted `Record` shapes (`@<since>` files) with Effect `Schema`, setting
    excess-property behavior explicitly (since `Schema.Struct` silently strips extra
    keys and `Schema.toJsonSchemaDocument` emits `{ dialect, schema, definitions }`
    with `additionalProperties: true`). Emit the normalized schema `protocol.mjs`
    expects without bumping `since`, re-seeding `protocol-baseline.json` once if only
    schema spelling changes.
  - Dynamic Draft 2020-12 validator: `@cfworker/json-schema@4.2.0` (MIT, 0 deps, ~33 KB
    minified with the official Draft 2020-12 meta-schema, pure-JS sync, no `eval`;
    `4.2.0` is the first release with `$dynamicRef`/`$dynamicAnchor`, so `4.1.9` fails
    Draft 2020-12 meta-schema subschema recursion) resolved all three Gate 0 blockers
    and passed all 143 real Leaf schemas across 22 registries, `kernel-registry.json`,
    and `state.schema.json` with 0 false rejections. Shipped with Stage 2 `page
    reference` and `page inspect`.
- **Parsers and packaging:** Bundling `lightningcss` and `oxc-parser` with `bun build`
  leaves native binary lookups that fail outside the repo, and `lightningcss` does not
  expose source line/column locations required by Leaf's CSS linter (`server/source/css-lint.ts`). Stage 2 uses
  pure-JS parsers (`acorn` for JS, `@csstools/css-tokenizer` +
  `@csstools/css-parser-algorithms` for CSS Syntax L3 with verified nested source
  locations, `parse5` for HTML, `markdown-it` for Markdown, and `effect/encoding/Toml`
  for config). Gate 0 also found that unpatched `Bun.build` on `playwright` embeds
  build-host `__dirname`; inlining `playwright-core`'s `package.json` and
  `browsers.json` removes host path leaks. Pin one Bun version across local setup,
  `@types/bun`, CI, and distribution, pass `--no-install`, and test the actual
  installed payload (including FFI, lazy Playwright launch, and detached parent exit)
  before asking the maintainer to settle distribution. Both tested Bun versions have
  known shutdown edge cases to guard against: Bun 1.3.5 hangs on server shutdown if an
  open stream is not closed by an explicit shutdown signal (Bun 1.4.5 closes at the
  timeout), whereas Bun 1.4.5 kept a timed-out detached starter alive on
  `StillStarting` where Bun 1.3.5 exited promptly.
- **HTTP, SSE, MCP, and CLI:**
  - Use `effect/http-api` (`HttpApi`, tested via `HttpApiTest`) for JSON endpoints
    (including `HttpApiSchema.StreamSse({ events, keepAlive })` where SSE shares the
    API contract) and `effect/http` `HttpRouter` (tested via `toWebHandler` /
    `toHttpEffect`) for documents, assets, and media, plus real socket tests for
    cookies, SSE disconnects, `HttpMiddleware.compression`, and graceful shutdown. Mark
    every HTTP write route `uninterruptible: true` so client disconnects cannot abort
    in-flight appends.
  - Use `effect/ai/McpServer.layerStdio` with `McpServer.addTool` (not
    `McpServer.toolkit`, which merges failed stdout/stderr/exit-status into one text
    block) and bound both child exit and stdout/stderr drains under the Codex deadline
    so background descendants holding stdout cannot outlive the timeout.
  - Use `effect/cli` `Command.runWith` with `renderErrors: false` and a custom
    `CliOutput.Presenter` (otherwise usage errors print help to stdout and break Leaf's
    JSON stdout contract). Build every ported CLI command with `resultCommand` or
    `linesCommand` (`server/platform/command-result.ts`, `#11346`) from the Effect
    `Schema` of what it prints so `--help` ends with the exact `RESULT` / `EACH LINE`
    fields for agents writing `jq` filters. Use `Command.unlisted` for hidden commands,
    trim `CliConfig.builtIns`, keep passthrough handling at the single command boundary
    that needs it (`package run`), keep `PAGE` renewal out of speculative parsing, and
    preserve `PrintsItself`, early results, streaming records, and separate-stderr
    refusals. Fold `background-watch.py`'s exact behavior (`LEAF_DELIVERS ==
    CLAUDE_PID`, signal forwarding, silent cancel, exit 2 only on clean nonempty wake)
    into `hook --watch`.
- **Single-thread concurrency and process model:** Keep one process per page
  (deliberate choice preserving failure isolation, per-page ports, and side-by-side
  Leaf versions). Exercise concurrent requests (such as commenting while layer
  composition runs) on one Bun thread and review growth with `leaf-dev bench` per root
  `AGENTS.md` ("Responsiveness"), introducing a Worker only if concurrent requests
  actually stall.

## Aberrations and APIs to fix

Track Python quirks, bugs, and overly convoluted internal APIs encountered during the
migration so we simplify or fix them instead of carrying them into TypeScript.

- **Sandbox bridge and `NO_PROXY`:** Never set `NO_PROXY=localhost,127.0.0.1` in
  `bin/leaf`; Claude Code's sandbox bridge must tunnel loopback over `HTTP_PROXY`
  `CONNECT` instead.
- **`tests/in_page/*.py` (142 generated Python caller stubs) and monolithic browser
  fixtures:** Replace across `#10097` (Stages 2–4) with `playwright/test` fixtures and
  a generic zero-codegen `inPage<typeof Mod>` caller type-checked directly against
  `tests/in_page/*.ts`.
- **Bun 1.4.5 macOS file watch FSEvents exhaustion:** Bun 1.4.5 moved `fs.watch(file)`
  onto FSEvents, which can exhaust on loaded Macs and fall back to the 1-second tick.
  Acceptable for CLI `page events --follow`, but Stage 3 serving must not rely on
  Bun's file watch for its 100 ms cross-process append SLA.
- **Bare CLI group exit codes (`leaf page` exits `2` on stderr in Click vs `0` on
  stdout in `effect/cli`):** Audit whether any caller relies on exit `2` for bare
  command groups, or drop Click's exit-2 quirk and keep exit `0` + help.
- **Integers `> 2^53` in `page events` JSON lines:** JS `JSON.parse`/`JSON.stringify`
  rounds integers above `Number.MAX_SAFE_INTEGER`. Before cutover, check whether any
  Leaf event or payload uses 64-bit integer IDs; if needed, stream raw lines for
  `page events` instead of round-tripping through `JSON.parse`.
- **Immediate post-cutover PR — freeze and delete `src/leaf/`:**
  - Switch `build/browser/contract-types.mjs` off `uv run python` (emit TS types
    directly from `kernel-registry.json`, `state.schema.json`, and TS schemas).
  - Have `build/browser/protocol.mjs` guard the TypeScript-owned state-home records
    (`session-state@1`, `bridge@1`, `bridge-session@1`).
  - Move `leaf-dev bench --read server` and `leaf-dev preview` off internal `leaf.*`
    imports; adopt the rule that `dev/` stays Python without importing `leaf`.
  - Delete `tests/model/` from a short explicit triage ledger instead of porting 1:1,
    and remove `.venv` usage from the 5 remaining TypeScript Playwright e2e specs.
  - Delete `src/leaf/`, `.config/importlinter.ini`, and server runtime dependencies
    from `pyproject.toml`.
- **Post-cutover Effect-idiom and porting cleanup backlog:**
  - Stop silently swallowing typed errors (~349 `Effect.ignore`/`orElseSucceed`
    sites, including 38 in `server/agents/hooks.ts`, where a corrupted session file
    currently exits 0 instead of reporting at the hook boundary).
  - Replace repeated inner `provide(...)` / `withFsPath(...)` wrappers (~200 sites)
    with `Effect.fn` trailing combinators.
  - Replace manual `serverScope` / `activeServer` / `closedRef` lifecycle tracking
    and `unknown` errors in `worker/server/agent.ts` with `RcRef` and typed errors.
  - Replace the `pendingArtifacts` side map in `server/serving/runtime.ts` (which
    clears past 128 entries and can race) by attaching the artifact on the cache key
    excluded from structural equality.
  - Unify the duplicate website page shell in `worker/server/http.ts` with
    `server/serving/page-server.ts`.
  - Remove Python bit-exact JSON hashing in `server/source/data.ts` once historical
    stored-page verification clears.
  - Unify duplicate session-phase derivation in `server/records/activity.ts` with
    `server/agents/sessions.ts`.
  - Split multi-domain `server/records/tasks-workflows.ts` and prune dangling
    `src/leaf/` comments across `server/`.
  - Fold `hooks/scripts/background-watch.ts` into `leaf hook --watch`.
  - Consolidate repeated page reads behind a `PageStore` service, tighten `endServer`
    PID `SIGTERM` handling, evaluate replacing `server/serving/tail.ts` with
    `JsonPatch`, and simplify `bigint` microsecond timestamps where `DateTime` suffices.

## Staged plan

**Landing rule:** A server change lands on `main` when it switches its command in
`bin/leaf` and deletes the Python it replaces (where no other caller remains), in the
same PR. Every cutover PR states the exact **commands switched in `bin/leaf`** and
**Python lines freed**. Keep differential parity against Python as a one-time cutover
verification, never a standing CI test in `test:server`. Before cutting any owner over,
reconcile intervening commits to its `src/leaf/` counterpart since implementation began,
and count direct Python callers that bypass `bin/leaf` (`bridge.py`, `handover_pass.py`,
and the container's `/usr/local/bin/leaf`) before deleting a module.

### Stage 1 — Storage, leases, harnesses, log, and first shipped commands

1. **Landed live commands (`leaf --root`, `leaf mcp`, `leaf page events`,
   `leaf page observations`):**
   - `leaf page events` and `leaf mcp`: `FileSystem.watch` +
     `Stream.tick("1 second")` + `Stream.mapAccumEffect` over `FileSystem.File`-backed
     `readTail`, and `McpServer.layerStdio` + `McpServer.addTool` with joint exit/drain
     deadline.
   - `leaf page observations`: `StateHome` `Context.Service`, `@<since>` typed `Record`
     readers, `HarnessReaders` (`Effect.cached` + `Cache.make`), and `ObservationLog`
     archive/gzip tailing.
   - `leaf page list` is implemented in `server/commands/page-list.ts` but held off
     `bin/leaf` until Stage 3B switches sessions, claims, and hooks together.
2. **Remaining Stage 1 streams:**
   - `#11300` (session/claim/harness writes) and `page list`'s cutover wait for Stage 3B's
     simplified session/claim/service model (`Sessions` and `Claims` as
     `Context.Service`s, a typed `Schema.Union` session owner, and per-harness modules).
   - Sandbox bridge (reconsidering raw byte framing since `KEY` hashes the bridge file;
     lands when hooks and sandbox dispatch cut over).
   - `PageTransaction` locked appends, `events.jsonl` `FileLock`, and attempt
     idempotency land with Stage 2/3 admission when their first switched command consumes
     them.
3. **Distribution (Option A2) and first `bin/leaf` cutover (landed):**
   - Leaf's server runs from committed `server/*.ts` on host `bun >= 1.4.5` with
     generated, tree-shaken bundles under `server/vendor/` (`tsconfig.json`, `*.js`,
     and `.LICENSES.txt`), built and verified by `build:browser` / `check:browser` and
     `dependency-bundles.mjs`. No first-party bundle is committed.
   - `bin/leaf` scans `$PATH:$HOME/.bun/bin` for `bun >= 1.4.5` upfront, resolves
     symlinks on `$0` (so `/usr/local/bin/leaf -> $LEAF_INSTALL/bin/leaf` finds the
     plugin root), bootstraps `.venv` via `uv sync` on first `--root` or `mcp` run,
     and dispatches switched commands before `SANDBOX_RUNTIME`.
   - `worker/Dockerfile` and `worker/leaf_website/server.py` route the hosted
     container's `leaf` entrypoint (`PATH`, `/usr/local/bin/leaf`, and
     `LEAF_COMMAND`) through `bin/leaf`.
   - `src/leaf/agents/mcp_tool.py`, Python's `mcp` CLI subcommand,
     `src/leaf/log/event_log.py:{follow_events,cmd_events}`,
     `src/leaf/base/event_reader.py:_line_start` (and `Tail.read_on`'s `after`
     parameter), `release_on_termination`'s `stops`/`status` parameters, Python's
     `page events` and `page observations` CLI implementations (leaving thin
     `os.execv` handoff stubs in `cli.py` for `leaf page --help` and direct Python
     invocations), and redundant Python CLI tests are deleted.
     `observation_log.py:{read_observations,observation_time}` stay for `dev/leaf_dev/`
     and Python tests until Wave 3 decoupling removes internal `leaf.*` imports.

### Stage 2 & Stage 3 — Ordered cutover sequence

- **Landed live commands (11 commands switched in `bin/leaf`, plus unlisted
  `page _lint-packages` and `leaf-dev lint`):**
  - Switched `bin/leaf` onto Bun (`server/main.ts` + `server/vendor/tsconfig.json`) for
    `--root`, `mcp`, `page events`, `page inspect`, `page observations`,
    `page reference`, `package list`, `package init`, `package install`, `package run`,
    and static `package check`.
  - **Stage 2C+2D (`page reference`, `page inspect`):** vendored pure-JS source readers
    (`parse5`, `@csstools/css-tokenizer`, `@csstools/css-parser-algorithms`, `acorn`,
    `markdown-it`, `markdown-it-task-lists`) and `@cfworker/json-schema@4.2.0` into
    `server/vendor/` (verified in `git archive HEAD` installs without `node_modules`).
    `server/source/registry.ts` derives declarations and layer facts from Effect v4
    `Schema`s with typed findings and `Result` instead of thrown errors. Deleted Python
    `cmd_reference` / `require_candidate` (`src/leaf/source/vocabulary.py`),
    `composed_instructions` / `LayerVocabulary.instructions`
    (`src/leaf/source/layer.py`), `cmd_inspect` (`src/leaf/serving/page_inspection.py`,
    keeping `inspect_artifact` for `http_routes.py`), and
    `tests/model/test_page_inspection.py` (keeping
    `tests/process/test_page_inspection.py` for `/api/inspect` and thin Click handoff
    stubs in `cli.py`).
  - **Stage 2G+2H (`#11398` — package CLI and static linters):** ported `package list`,
    `package init`, `package install`, `package run`, static `package check`, unlisted
    `page _lint-packages`, `leaf-dev lint`, and canonical pure-JS CSS, JS, and package
    linters (`server/source/{styles,css-lint,js-lint,package-lint}.ts`,
    `server/pages/packages.ts`, `server/platform/sandbox.ts`,
    `dev/leaf_dev/commands/lint.mjs`). Deleted `src/leaf/source/css_lint.py`,
    `src/leaf/source/js_lint.py`, and redundant Python package, lint, and finding
    handlers and tests (layer provenance — `archived.txt` and `.gitattributes` — and
    page-level markup checks remain for Wave 3).
- **Next ordered streams:** The remaining ~59k lines of `src/leaf/` are one coupled
  lump kept alive by `hook` and `_serve`. One-way Python -> Bun calls unlock standalone
  early deletions (Stage 2G+2H and Stage 3C-1); the rest flips atomically in Wave 3
  alongside `worker/server/` and `leaf.*` import decoupling so Wave 3 deletes
  `src/leaf/` and `worker/leaf_website/`.
  1. **Stage 3C-1 — Native Playwright render check and static export:** port render
     check (with `render-probes/*.js`) to TypeScript/Bun (`server/render/`) using a
     **URL-on-stdin handoff** from Python's existing `preview_server` to Bun
     `page _render-check` (no standalone unrouted preview server; vetted
     `server/serving/` code goes straight into Stage 3A's one live `PageServer`).
     Delete Python's render check once callers switch, keeping
     `src/leaf/source/render_probes.py` only while `dev/` and Python tests still import
     it ahead of Wave 3 decoupling. Follow up by routing static export
     (`src/leaf/pages/exporting.py`) onto `server/render/`'s TypeScript Playwright path
     so Python `playwright` (48.9 MB wheel) moves from runtime to dev dependencies.
  2. **Stage 2E+3A+3B — Wave 3 unified cutover (folds, served-state, one live
     `PageServer`, unified sessions/claims/hooks/bridge, and `worker/server/`):**
     - **Stage 2E-2 -> Stage 3A warm-cache and `ServedState` boundary:** back revision
       reads with `Cache.make`, invalidate on package-stamp changes, hold activation
       state in memory, and expose a typed `ServedState` boundary so live serving meets
       the `< 100 ms` SLA.
     - Settle the event admission `meaning`/`facts` contract, `PageSource`,
       served-state schema contract, transaction/publication ordering, and
       `hook --watch` (replacing `hooks/scripts/background-watch.py`).
     - Port writable revision capture and activation (only `inspect`'s read-only
       revision capture exists on `main`), file bindings, runtime bundling (reconciling
       `build/runtime-bundle.mjs` and `#11020`), data contracts (JMESPath), pure domain
       folds (`rank.ts` imported from `browser/runtime/lib/`), one live `PageServer`
       (`HttpApi`/`HttpRouter`), unified sessions/claims/service `@1` records
       (replacing unrouted `server/commands/page-list.ts`, `server/agents/claims.ts`,
       and unused `FileLock.acquireForStart`/`supersede`), agent
       delivery/wake/queue/presence, hosting, vendoring/renewal, export
       (`static-export.js`), layer provenance (`archived.txt`, `.gitattributes`),
       page-level markup checks, and all remaining CLI commands.
     - **Hosted website (`worker/server/`):** settle the hosted storage and site-build
       contract (`worker/leaf_website/storage.py` durable draft persistence before
       replacement/ack, snapshot format, and live-shell writer) shared with
       `dev/leaf_dev/commands/site/_build.py`, `dev/leaf_dev/website.py`, and
       `tests/process/website_server/`. Port `worker/leaf_website/` onto
       `worker/server/` through three small `server/` seams: a `DraftsHost` service,
       `PageRequestContext` asset/head hooks, and a parameterized
       `capturePageSnapshot`. Ship `worker/server/` with a Bun `Worker` stall watchdog,
       `NODE_EXTRA_CA_CERTS`, `build/vendor.mjs` tracing `worker/server/main.ts`, and
       `worker/Dockerfile` switched to Bun.
     - **Decoupling, verification, and `src/leaf/` deletion:** in parallel, decouple
       shared Python test helpers, `tests/journeys/`, and `dev/leaf_dev/` off internal
       `leaf.*` imports (onto `bin/leaf` and on-disk files). Triage `tests/model/`
       (~70k lines; 71/77 files import `leaf`) with an explicit ledger before deletion,
       add CI `LEAF_BIN` coverage running `tests/e2e` against the Bun server, verify
       all harness journeys (Claude Code, Codex, Pi, Antigravity), move non-Python
       assets out of `src/leaf/` (`turn-end-check.md` and `src/leaf/*.md`) to their
       owning `server/` locations, switch `build/browser/contract-types.mjs` off
       `uv run python`, and delete `src/leaf/`, `worker/leaf_website/`,
       `.config/importlinter.ini`, and the server runtime dependencies from
       `pyproject.toml`.
- **TypeScript Playwright harness (`#10097`):** Runs in parallel across Stages 2–4 on
  the already-installed `playwright@1.66.0` (`playwright/test` on Node 22+, zero new
  dependencies), wired into `.github/workflows/ci.yaml`. Keep differential parity
  against Python as a one-time cutover check rather than a standing CI test in
  `test:server`.

### Stage 4 — Remaining `#10097` migration and `dev/leaf_dev/` scope

- Complete any remaining `#10097` TypeScript Playwright migration for `tests/browser/`,
  `tests/journeys/`, `tests/smoke/`, and `tests/process/` files, retiring
  `tests/conftest.py`'s `sys.executable -m leaf` wiring, `tests/render_harness.py`,
  `tests/interact_support.py`, in-page Python caller codegen, and
  `tests/served_records.py` (keeping `tests/js_facts.mjs` only where browser AST checks
  still have callers). Move each CI tier as its tests land.
- Apply the maintainer's Stage 4 decision on `dev/leaf_dev/` and `dev/tests/` (either
  port all of `dev/leaf_dev/` to TypeScript to remove Python from the repository, or
  keep standalone analysis and eval scripts in Python calling `bin/leaf`).

## Waiting on maintainer

- **Stage 4 scope of `dev/leaf_dev/` (deferred to Stage 4):** once the server, website,
  and `#10097` Playwright suite cut over, decide whether to port all of `dev/leaf_dev/`
  to TypeScript to remove Python from the repository, or keep standalone analysis and
  eval scripts in Python calling `bin/leaf`.

**Settled:**

- **Keep dual-stream CLI refusals:** preserve stdout refusal JSON (`#5964`) plus
  separate-stderr `leaf: <error>` (`#10526`, `fstat(1, 2)` / `LEAF_STDERR_APART`, ~40
  lines in `server/platform/`).
- **Relax error-wording parity in `dataVersion` and `server/source/registry.ts`:** hash
  error presence rather than runtime prose in `dataVersion`, and let
  `server/source/registry.ts` emit Effect's native Schema messages
  (`SchemaIssue.makeFormatterStandardSchemaV1()`) rather than inspecting internal
  Effect AST issue annotations.
- **Bring `worker/leaf_website/` into Wave 3 and run `tests/e2e` against Bun via
  `LEAF_BIN`:** Wave 3 flips `PageServer`, hooks/delivery/wake/agents, and remaining
  CLI commands together on `@1` records (no temporary Python hook bridge) while early
  standalone deletions (`Stage 2G+2H`, `Stage 3C-1`, `page state`) still land ahead of
  it. Port `worker/leaf_website/` (`worker/server/`, replacing 2,929 Python lines and
  10.5k Python test lines and freeing 78% of `src/leaf/`) alongside Wave 3, and add CI
  `LEAF_BIN` coverage running `tests/e2e` against the Bun server.
- **Decouple surviving Python test support and `dev/leaf_dev/` off internal `leaf.*`
  imports now:** replace the hot `leaf.*` imports in shared Python test helpers and
  `tests/journeys/`, and switch `dev/leaf_dev/` onto `bin/leaf` and on-disk files in
  parallel so Wave 3 deletes `src/leaf/`. Porting standalone `dev/leaf_dev/` scripts to
  TypeScript stays a Stage 4 decision.
- **Real triage on remaining `#10097` Playwright batches:** drop browser tests that
  only assert internal code shape, move unit-level assertions to `tests/runtime/`, and
  record every drop in each PR's Triage Ledger instead of porting 1:1.
- **Drop cross-version `other-version` state-home guard:** treat old Python state-home
  records as disposable (`AGENTS.md`, "Stage") and start the unified Stage 3B
  session/claim/service records cleanly at `@1` (−90 lines).
- **Narrow literal `import("playwright-core")` lazy allowlist:** allow literal
  `import("playwright-core")` in `build/vendor.mjs` (validated on original TypeScript
  inputs via `oxc-parser`), bundling `server/vendor/playwright-core.js` with zero load
  on CLI startup.
- **Keep Python features moving during the flip:** do not freeze non-migration Python
  feature edits in `src/leaf/records/`, `src/leaf/log/`, or `src/leaf/serving/`;
  reconcile intervening `src/leaf/` commits into `server/` before each cutover and
  Wave 3.
- Keep `leaf package run` supporting PEP 723 Python scripts (via optional host `uv`)
  and leave generalizing it to arbitrary executables or TypeScript scripts for Stage
  3–4. Keep one server process per page.
- **Distribution (Option A2) and `bin/leaf` refusals:** Ship committed `server/*.ts` run
  by host `bun >= 1.4.5` with generated, tree-shaken `server/vendor/` bundles +
  `server/vendor/tsconfig.json` via `--tsconfig-override` (no committed first-party
  `dist/leaf.mjs` and no compiled binaries). Keep `bin/leaf`'s five specific Bun
  refusal messages. Stages 1–3 require both `uv` and `bun`; Stage 4 drops `uv`.
- **Container CLI routing:** `worker/Dockerfile` and `worker/leaf_website/server.py`
  route through `bin/leaf` (landed in `#11366`) so switched Python CLI handlers can be
  deleted per command without waiting for the hosted website port.
- **Session/claim/service consolidation:** Simplify session, claim, and service records
  in one clean Stage 3 cut; keep `#11300` and `page list`'s `bin/leaf` cutover held
  until that cut lands.
- **CLI `--help` result schemas (`#11346`):** Every ported TypeScript CLI command uses
  `resultCommand` or `linesCommand` (`server/platform/command-result.ts`) so `--help`
  ends with the Effect `Schema` of what it prints.
- **Stage 2C/2D scope calls:** Keep the temporary 3-day `minimumReleaseAgeExclude` for
  `@cfworker/json-schema@4.2.0` until `2026-12-27`; drop `oneOf`/`anyOf` branch-ranking
  heuristics in `server/source/schema.ts` while keeping single type-matched field
  descent; skip unrelated CSS and `vendor/` checks in `leaf page reference`; keep
  composed layer sheet totals in `leaf page inspect`.

## How the work runs

- **Keep this plan current with operational adjustments:** Whenever we change how the
  migration operates, update this note in the next landing so later sessions and
  reviewers inherit the rule.
- **One overview session and concurrent builders:** Builders run concurrently on
  independent streams within a stage only after that stage's shared contracts land. No
  two builders edit one owner or unsettled contract.
- **Shared-host Playwright load:** Run at most 2 concurrent Playwright builders locally,
  strictly `--workers=1` sequentially per builder (`<= 4` workers total), leaving broad
  sweeps to CI (`tests/AGENTS.md`, "Selecting checks").
- **Firefox browser warnings in Playwright:** Never wrap an expected Firefox browser
  warning in `test.fail` (`tests/e2e/harness/fixtures.ts` skips end-of-test error
  checks when `status !== expectedStatus`, turning nightly `browser-firefox` red).
  Assert the warning with `consumeBrowserErrors` instead.
- **Dedicated `tests/e2e/harness/` consolidation:** Keep individual `#10097` migration
  PRs off `tests/e2e/harness/` so PR CI stays focused, batching shared helper
  consolidations into dedicated harness PRs.
- **Delete replaced code and tests in the same PR:** Every `#10097` Playwright PR
  deletes its replaced Python test files and any fixtures or imports `vulture` or
  `ruff` flags as dead, updating comments that named the deleted files. Before
  deleting a parametrized Python cross-browser test, tag its TypeScript replacement
  with `@firefox` (run by `firefox-main` in CI) and `@webkit` (run by `webkit-main` in
  CI, landed in `#11381`) as applicable so main-push and pull-request Firefox and
  WebKit coverage stays intact. Every `bin/leaf` command cutover deletes every Python
  command handler, module, and test with no remaining caller in the same PR.
- **Host Bun floor in project setup and CI:** Keep the `bun >= 1.4.5` floor in
  `dev/leaf_dev/commands/setup.py` (`wt setup`), `.github/actions/setup/action.yaml`,
  `publish-site.yaml`, and `worker/Dockerfile`. Have `bin/leaf` scan every `bun`
  binary across `$PATH:$HOME/.bun/bin` so an older first entry never shadows a
  qualifying install.
- **Cross-harness review and `/make-parsimonious` gate:** Every non-trivial stage PR
  gets an independent cross-harness review and `/make-parsimonious` cut list (Opus or
  Astra), applies every zero-user-loss cut, and verifies its fixes with `--resume`
  before opening the PR.
- **Stop and ask the maintainer when** a change would remove a shipped feature, change
  user-visible behavior or process isolation, add a native binary dependency or
  workaround for Effect/Bun, weaken or drop behavioral test coverage without an
  explicit replacement, or need a second try at the same fault.
- **Cross-harness direction audits:** At Gate 0, after Stage 2, after Stage 3, and
  every 3–4 hours of active work, a fresh Opus (Claude Code) or Astra (Codex) reviewer
  receives only the maintainer's original goal, brief pointers to past Effect UI
  off-track mistakes (without overfitting), and the repository state and merged diffs
  (no plan narrative). It checks that the code follows our core principles (plain,
  plastic, idiomatic Effect v4, fixing or recording Python aberrations and convoluted
  APIs instead of porting them robotically), and adjusts this plan if drift appears.
  Drift pauses new builder dispatch until resolved.
