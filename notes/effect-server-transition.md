# Effect server transition

Plan for replacing Leaf's Python server (`src/leaf/`) and hosted website server
(`worker/leaf_website/`) with TypeScript written in idiomatic Effect v4 (`effect@4.2.1`)
on Bun (`@effect/platform-bun@4.2.1`), cutting over commands incrementally on disk with
no cross-language RPC bridge, and moving the Playwright test suite to TypeScript
([#10097](https://github.com/max-sixty/leaf/issues/10097)) alongside the owners it
tests.

This note holds the goal, the rules taken from the Effect UI transition, the Effect v4
and platform contracts, the dependency-ordered stages, open maintainer decisions, and
how the work runs. A landing removes finished items from this file.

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
  owner it replaces; Python modules are deleted once their last caller moves.
- Record formats keep their current `since` numbers during the transition so Bun and
  Python processes share `events.jsonl`, `revisions/`, `@<since>` records, and kernel
  `flock(2)` locks directly on disk without an RPC layer.

## Rules from the Effect UI transition

Repeated course corrections during the Effect UI transition
(`notes/effect-ui-transition.md`) showed where migrations drift when attached to
arbitrary constraints. Six rules govern this migration:

- **Measure removed owners, not synthetic counts.** Judge each landing by which Python
  command, dependency, or adaptation disappears and by Effect's guides
  (`node_modules/effect/AGENTS.md` and `node_modules/effect/ai-docs/`), not by a custom
  metric.
- **Trace a real user action end to end before calling an owner gone.** At each gate,
  trace a comment from browser gesture through admission, append, `/api/news`, wake,
  and redisplay, and a draft from keystroke through save and recovery, naming which
  owner decides each transition.
- **Rebuild whole owners rather than wrapping old ones.** Never wrap Python behind RPC
  or wrap imperative TypeScript classes in thin service shells.
- **Do not add rigid layer lints or Effect-per-method wrappers.** Enforce only
  acyclicity on `server/`. Colocate `static readonly layer` on each `Context.Service`
  class per Effect's guide (separating a bare tag only where platform implementations
  diverge or a cycle requires inversion), and keep pure transforms as plain functions.
- **Settle shared contracts before parallel fan-out.** Land shared data types, error
  shapes, and service interfaces before dispatching concurrent builders for a stage.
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
  HTTP/SSE serving (`serving/`), hosting, vendoring and render check (`pages/`), and
  CLI entrypoints (`commands/`). Keep `worker/server/` beside `worker/src/`.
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
  - Dynamic Draft 2020-12 validator selection stays open until Stage 2: Gate 0 trials
    found an upstream `unevaluatedProperties` bug in `ajv@8.20.0` under
    `dependentSchemas`/`anyOf`, while `@cfworker/json-schema@4.1.9` missed recursive
    `$dynamicRef` evaluation and meta-schema checks (`{ title: 42 }`) and dropped
    `format: "email"`. Re-evaluate against the full Leaf corpus before Stage 2 selects
    one.
- **Parsers and packaging:** Bundling `lightningcss` and `oxc-parser` with `bun build`
  leaves native binary lookups that fail outside the repo, and `lightningcss` does not
  expose source line/column locations required by `css_lint.py`. Stage 2 will use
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
    JSON stdout contract). Use `Command.unlisted` for hidden commands, trim
    `CliConfig.builtIns`, keep passthrough handling at the single command boundary that
    needs it (`package run`), keep `PAGE` renewal out of speculative parsing, and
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

## Staged plan

Before cutting any owner over, reconcile intervening commits to its `src/leaf/`
counterpart since implementation began. Once an owner's Bun implementation is live on
`main` while Python callers still reach the old copy, any behavior change to that owner
lands in both copies in the same commit. Most Python deletion happens once the website
and test callers move (Stage 3–4); count direct Python callers that bypass `bin/leaf`
(`bridge.py`, `handover_pass.py`, and the container's `/usr/local/bin/leaf`)
before deleting a module.

### Stage 1 — Storage, leases, harnesses, log, and first shipped commands

**Landing rule (from Gate 0 review):** A `server/` module lands on `main` with its
first live consumer — a real Leaf CLI command or test harness exercising real Leaf
behavior, even before `bin/leaf` switches callers onto it. Throwaway trials stay on
their branch and only their conclusions land here. Gate 0's `server/platform/` modules
(`posix`, `file-lock`, `process-info`, `run-main`, `cli-presenter`) are the one
foundation exception, already proved on macOS and Linux CI and consumed directly by
Stage 1; its toy vertical slice did not prove log sharing, real pages, drafts, or the
real browser runtime and was kept off `main`.

1. **First live commands (`leaf page events [--follow] [--after SEQ]` and `leaf mcp`):**
   Land only the code these live consumers actually call — never land speculative
   `RecordStore`, `PageTransaction`, or custom `watch.ts` layers ahead of their first
   live caller:
   - `leaf page events`: `FileSystem.watch` + `Stream.tick("1 second")` +
     `Stream.mapAccumEffect` over `FileSystem.File`-backed `readTail` and pure
     `advanceTail`/`parseEvents` (preserving unrecognized event kinds and fields).
   - `leaf mcp`: `McpServer.layerStdio` + `McpServer.addTool` with joint exit/drain
     deadline and shared upward `pluginRoot`/`launcher` discovery.
   - Narrow `server/platform/` helpers (`writeFdLine`, `stdoutStderrApart`, `runMain`
     with `SignalExit`, unified `RefusedError` + `printsItself` combinator).
2. **Remaining Stage 1 streams (each lands its own storage/record primitives with its
   first live consumer):**
   - `RecordStore` and typed `@<since>` records (`SESSION`, `SESSION_RUNTIME`, `CLAIM`,
     atomic `replaceBytes` + `fsyncParents`) land alongside leases, sessions, claims,
     harnesses (handling cross-user ancestry), and `ObservationLog` (with
     `interaction-batch.schema.json`).
   - Sandbox bridge (reconsidering raw byte framing since `KEY` hashes the bridge file).
   - `PageTransaction` locked appends, `events.jsonl` `FileLock`, and attempt
     idempotency land with Stage 2 admission when a live writer consumes them.
3. **Distribution and first `bin/leaf` cutover:** Before switching `leaf page events`,
   `leaf page observations`, and `leaf mcp` in `bin/leaf`, verify three pre-cutover
   checks: integers `> 2^53` in `page events` JSON lines (JSON precision vs Python),
   bare `leaf page` exit code (`0` in `effect/cli` vs `2` in Python), and bundling
   `leaf mcp` (55 MB RSS bundled vs 177 MB from source). Once the maintainer picks the
   distribution model from the real installed payload trial (covering FFI, lazy
   Playwright launch, detached parent exit, `dev/leaf_dev/arms.py`,
   `.github/workflows/publish-site.yaml`, and `bin/leaf` launcher checks), switch
   those commands in `bin/leaf` and port their `tests/model/` and `tests/process/`
   coverage into the CI-run `pnpm run test:server` suite.

### Stage 2 — Source parsing, registry, admission, pure folds, and TypeScript Playwright harness

- **Settle first:** Dynamic Draft 2020-12 validator parity on the real Leaf corpus,
  `SourceDocument` (`parse5` node shape and offsets), `LayerComposition`, and event
  admission `meaning` / `facts` contract. (For `#10097`, the already-installed
  `playwright@1.66.0` directly ships `playwright/test` on Node 22+ with zero new
  dependencies, worker-scoped browsers, projects, traces, `--only-changed`,
  `--repeat-each`, `--shard`, and `--fail-on-flaky-tests`; start the real browser test
  migration with `tests/browser/drafts/test_keys.py`, which exercises real authoring,
  keyboard/pointer interactions, `events.jsonl` persistence, Chromium + Firefox parity,
  and four `tests/in_page/*.ts` modules with zero Python internals.)
- **Scope:** Pure-JS HTML/CSS/JS/Markdown/URL/passage readers, layer composition and
  provenance (with `archived.txt` and `.gitattributes`), revision capture, file
  bindings, runtime bundling (reconciling `build/runtime-bundle.mjs` and `#11020`),
  data contracts (JMESPath), pure domain folds, event admission, revision activation,
  and static checks (reconciling `#11235`). Import `rank.ts` from `browser/runtime/lib/`.
- **Live consumers, CI, and exit checks:** Start the TypeScript Playwright test harness
  (`#10097`) wired into `.github/workflows/ci.yaml` (carrying test tiers, changed-test
  selection, flake tooling, and typed in-page module calls), running against both
  servers while serving ports. Port model tests for source, registry, admission, folds,
  and static checks; verify differential parity against Python across `examples/` and
  `docs/`. Leave `page init`, write commands, and `session-review` on Python until
  Stage 3 supplies vendoring, hosting, agents, and render checks.

### Stage 3 — Serving, agents, hosting, vendoring, render check, and full CLI cutover

- **Settle first:** `PageSource`, served-state schema contract (serving both TS types
  and existing schema/doc consumers), transaction and publication ordering (what runs
  under the lock, what persists before acknowledgement, what survives request
  cancellation), and `hook --watch` taking over `hooks/scripts/background-watch.py`.
- **Scope:** HTTP/SSE serving (`HttpApi`/`HttpRouter`, security middleware,
  `/api/news`, drafts, media, connections, samples, handover pass, listing publisher,
  lifetime), agent delivery/wake/queue/presence/Codex/LLM/thread workflows, page
  hosting, vendoring and layer renewal, package operations, export (with
  `static-export.js`), native JS Playwright render check (with `render-probes/*.js`),
  and all remaining CLI commands (`page init`, `session-review`, write commands, hooks).
- **Live consumers, CI, and exit checks:** Cut over every remaining `bin/leaf` command,
  retire `hooks/scripts/background-watch.py`, switch `build/browser/contract-types.mjs`
  off `uv run python`, port corresponding model and process tests into CI, and verify
  all harness journeys (Claude Code, Codex, Pi, Antigravity).

### Stage 4 — Hosted website (`worker/server/`) and Python retirement

- **Settle first:** Hosted storage and site-build contract (`worker/leaf_website/storage.py`
  durable draft persistence before replacement/ack, snapshot format, and live-shell
  writer) shared by `worker/server/`, `dev/leaf_dev/commands/site/_build.py`,
  `dev/leaf_dev/website.py`, and `tests/process/website_server/`.
- **Scope:**
  1. Port `worker/leaf_website/` together with its site-build callers and website
     verification tests onto `server/` + `BunHttpServer`, and switch
     `worker/Dockerfile` to Bun.
  2. Complete the `#10097` TypeScript Playwright migration for `tests/browser/`,
     `tests/journeys/`, `tests/smoke/`, and remaining `tests/process/` files, retiring
     `tests/conftest.py`'s `sys.executable -m leaf` wiring, `tests/render_harness.py`,
     `tests/interact_support.py`, in-page Python caller codegen, and
     `tests/served_records.py` (keeping `tests/js_facts.mjs` only where browser AST
     checks still have callers). Move each CI tier as its tests land.
  3. Move remaining non-Python assets out of `src/leaf/` (`turn-end-check.md` and the
     six `src/leaf/*.md` protocol references) to their owning `server/` locations.
  4. Cut `dev/leaf_dev/` and `dev/tests/` off `src/leaf` per the maintainer's scope
     decision, then delete `src/leaf/`, `worker/leaf_website/`,
     `.config/importlinter.ini`, and the server runtime dependencies from
     `pyproject.toml`.

## Waiting on maintainer

- **Distribution and host runtime (re-verify on Stage 1's actual installed payload):**
  Choose between (A) a bundled pure-JS entrypoint run by host `bun --no-install` vs (B)
  per-platform compiled binaries via `bun build --compile` once Stage 1 tests the real
  installed command payload (including FFI, lazy Playwright launch, and detached parent
  exit on the pinned Bun version).
- **Scope of `dev/leaf_dev/` migration:** Port all of `dev/leaf_dev/` to TypeScript so
  the repository drops Python, or move only product-coupled tools and keep standalone
  analysis/eval scripts in Python calling `bin/leaf`.

**Settled:** Keep `leaf package run` supporting PEP 723 Python scripts (via optional
host `uv`) and leave generalizing it to arbitrary executables or TypeScript scripts for
Stage 3–4. Keep one server process per page.

## How the work runs

- **One overview session and concurrent builders:** Builders run concurrently on
  independent streams within a stage only after that stage's shared contracts land.
  No two builders edit one owner or unsettled contract.
- **Stop and ask the maintainer when** a change would remove a shipped feature, change
  user-visible behavior or process isolation, add a native binary dependency or
  workaround for Effect/Bun, weaken or drop behavioral test coverage without an
  explicit replacement, or need a second try at the same fault.
- **Cross-harness direction audits:** At Gate 0, after Stage 2, after Stage 3, and
  every 3–4 hours of active work, a fresh Opus (Claude Code) or Astra (Codex) reviewer
  receives only the maintainer's original goal, brief pointers to past Effect UI
  off-track mistakes (without overfitting), and the repository state and merged diffs
  (no plan narrative). It checks that the code is idiomatic Effect v4 and not drifting
  into arbitrary constraints, and adjusts this plan if drift appears. Drift pauses new
  builder dispatch until resolved.
