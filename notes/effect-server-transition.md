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
  `Effect.acquireRelease` runs acquisition uninterruptibly by default, open and
  register FD cleanup first, wait interruptibly on `LOCK_EX | LOCK_NB` contention using
  `Schedule` so the Bun event loop never blocks and terminating watches stay
  cancellable, and keep only the final `stillNamed` check and ownership transfer
  uninterruptible. Separate the two release constructors in types: ordinary locks call
  `flock(LOCK_UN)` before `close()` (preventing forked children from holding a released
  lock until `exec`), while start-handoff locks only `close()` in the parent so the
  child's lock stays held. Never create `events.jsonl` on lock acquisition. Start
  without an in-process `Semaphore` because independent opens already arbitrate through
  the kernel.
- **Detached child handoff:** `src/leaf/base/detached.py` uses a one-way answer pipe
  and inherited lock descriptor (`--starter ANSWER LOCK`). Implement this directly with
  Effect's `ChildProcess.make` (`detached: true`, numeric `additionalFds` for the
  answer pipe and lock FD, and `handle.unref`). Do not clear `FD_CLOEXEC` globally in
  the parent. Verify child answer, child refusal, child crash before answering, and
  starter deadline (`StillStarting`, where the child still finishes and releases the
  lock) on both macOS and Linux.
- **`ProcessInfo`:** Must supply `pidAlive` (distinguishing macOS Seatbelt `EPERM` on
  this user's PID from another user's recycled PID), parentage, executable identity,
  and `argv` (needed by `codex.CodexHarness.owner` and
  `claude_code.ClaudeCodeHarness.watches_between_turns`). Verify macOS
  (`libproc` + `sysctl(KERN_PROCARGS2)` or an existing binding) inside the Seatbelt
  sandbox alongside Linux `/proc`.
- **File watching:** Start from Effect's `FileSystem.watch` (and `WatchBackend` if
  needed) before building a custom observer. Gate 0 verified install-before-observe
  (`onReady`), directory inode pinning (`fstat` vs `stat`), and two Bun 1.3.5 macOS
  gaps: `fs.watch(dir)` misses in-place file appends (use `fs.watch(file)` alongside
  directory watches) and silently drops directory events when `fseventsd` exhausts its
  client cap (Stage 1/3 needs a macOS `FileSystem.WatchBackend` or kqueue/FSEventStream
  check to detect watch-limit exhaustion).
- **Schemas and validation:**
  - Keep `browser/runtime/kernel-registry.json` as the single source of `$events.kinds`
    and `$events.protocol`.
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
  - Use `@cfworker/json-schema` (zero dependencies, native Unicode `RegExp`, no
    `eval`/`new Function`) for dynamic Draft 2020-12 widget and data-contract schemas
    plus `leaf:` `$ref` resolution (`ajv@8.20.0` was disqualified in Gate 0 by an
    upstream `unevaluatedProperties` bug under `dependentSchemas`/`anyOf` that rejected
    normal comment events in `state.schema.json`).
- **Parsers and packaging:** Bundling `lightningcss` and `oxc-parser` with `bun build`
  leaves native binary lookups that fail outside the repo, and `lightningcss` does not
  expose source line/column locations required by `css_lint.py`. Use pure-JS parsers:
  `acorn` (JS), `@csstools/css-tokenizer` + `@csstools/css-parser-algorithms` (CSS
  Syntax L3; `css-tree` failed five Leaf contracts), `parse5` (HTML), `markdown-it`
  (Markdown), and `effect/encoding/Toml` (config). A 10-line `Bun.build` plugin
  inlines `playwright-core`'s `package.json` and `browsers.json` and strips build-host
  `__dirname`, making both the JS bundle and compiled binary self-contained with system
  Chrome. Pass `--no-install` to Bun and pin a minimum Bun version.
- **HTTP, SSE, MCP, and CLI:**
  - Use `effect/http-api` (`HttpApi`, tested via `HttpApiTest`) for JSON endpoints that
    benefit from typed contracts and `effect/http` `HttpRouter` (tested via
    `toWebHandler` / `toHttpEffect`) for documents, assets, media, and SSE, plus real
    socket tests for cookies, SSE disconnects, `HttpMiddleware.compression`, and
    graceful shutdown. Use `effect/encoding/Sse` (or `HttpApiSchema.StreamSse`) while
    keeping an explicit owner for initial readings, heartbeat comments, draft-only
    updates, and optional page listings.
  - Trial `effect/ai/McpServer.layerStdio` (preserving per-call process-group teardown
    and Codex's deadline) before writing a custom stdio JSON-RPC server.
  - Use `effect/cli` `Command.runWith` with `renderErrors: false` and a custom
    `CliOutput.Presenter` (otherwise usage errors print help to stdout and break Leaf's
    JSON stdout contract). Use `Command.unlisted` for hidden commands, trim
    `CliConfig.builtIns`, handle passthrough flags (`leaf package run`), keep `PAGE`
    renewal out of speculative parsing, and preserve `PrintsItself`, early results,
    streaming records, and separate-stderr refusals. Fold `background-watch.py`'s exact
    behavior (`LEAF_DELIVERS == CLAUDE_PID`, signal forwarding, silent cancel, exit 2
    only on clean nonempty wake) into `hook --watch`.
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

### Gate 0 — Platform, packaging, and end-to-end Playwright slice (serial)

Prove the risky platform contracts, clean outside-the-repo packaging, and the target
TypeScript Playwright workflow before fanning out any builders:

1. **Tooling and packaging trial:** Add `@effect/platform-bun@4.2.1` (and
   `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`), `server/tsconfig.json`, and
   `pnpm run test:server`. Bundle the pure-JS parser stack (`parse5`, `acorn`, chosen
   pure-JS CSS parser, `markdown-it`), Draft 2020-12 validator, and `playwright`
   (checking `browsers.json` lookup with system Chrome) and execute the bundle in an
   isolated directory outside the repo with `bun --no-install` and no `node_modules`.
2. **Platform and Effect trials (macOS + Linux CI + macOS Seatbelt sandbox):** Prove
   `FileLock` (interruptible contention, `stillNamed`, `supersede`, both release modes,
   and cross-process contention with Python `fcntl.flock`), `ProcessInfo` (including
   `argv` and Seatbelt `EPERM`), `ChildProcess` detached handoff with `additionalFds`
   (answer, refusal, crash before answering, and `StillStarting` deadline) on macOS and
   Linux, `FileSystem.watch`
   (including Linux directory replacement and watch-limit handling),
   `Runtime.makeRunMain` (`SIGHUP`), `effect/cli` `CliOutput.Presenter`, and
   `McpServer.layerStdio`.
3. **End-to-end vertical slice + first `#10097` test (on branch):** Build a minimal
   working slice that initializes a page, admits a comment to `events.jsonl`, serves
   `/api/state` and SSE `/api/news` over `BunHttpServer`, survives interruption and
   page reload, and is verified by a TypeScript Playwright test (including typed
   in-page module calls) plus a candidate `bin/leaf` route kept on the trial branch
   until distribution is chosen.
4. **Gate 0 review and distribution decision:** Fresh Opus and Astra review of Gate 0
   code, packaging results, and the end-to-end comment/draft trace. Maintainer chooses
   the distribution model from the trial results before any `bin/leaf` Bun route lands
   on `main`.

### Stage 1 — Storage, leases, harnesses, log, and first shipped commands

- **Settle first:** Distribution implementation (installed payload in
  `dev/leaf_dev/arms.py`, `.github/workflows/publish-site.yaml`, hosted container
  support if needed, and `bin/leaf` launcher checks for sandbox routing, Windows,
  missing files, and Codex missing-runtime output), typed `Record` constructor
  (`@<since>` and baseline export), lock ordering and `PageTransaction` contract
  (whether the lock is held across async yields), unified refusal JSON shape (CLI,
  HTTP, MCP), session/claim schemas, and the `source/` primitives `log/` needs
  (`kernel` facts and `page_inputs`).
- **Scope:** Atomic durable storage, record persistence, leases, sessions, claims,
  harnesses, event log (append, attempt idempotency, `Stream` `--follow`), observation
  log (with `interaction-batch.schema.json`), and sandbox bridge (reconsidering raw
  byte framing since `KEY` hashes the bridge file).
- **Live consumers, CI, and exit checks:** Wire `pnpm run test:server` into
  `.github/workflows/ci.yaml`. Switch `leaf page events`, `leaf page observations`, and
  `leaf mcp` (via `McpServer`) in `bin/leaf` once distribution is live, porting their
  `tests/model/` and `tests/process/` coverage into the CI-run Bun suite.

### Stage 2 — Source parsing, registry, admission, pure folds, and TypeScript Playwright harness

- **Settle first:** `SourceDocument` (`parse5` node shape and offsets),
  `LayerComposition`, dynamic Draft 2020-12 validator, and event admission `meaning` /
  `facts` contract.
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

- **Distribution and host runtime (Gate 0 packaging trial complete):** Choose between
  (A) a bundled pure-JS entrypoint run by host `bun --no-install` (`907 KiB` pure-JS
  core / `4.62 MiB` with lazily loaded Playwright, `~61 ms` steady-state cold start,
  zero build-host leaks or sidecar files) vs (B) per-platform compiled binaries via
  `bun build --compile` (`58–62 MiB`, `~59 ms` steady-state cold start, `~600–800 ms`
  first-run macOS Gatekeeper hit, requires external release hosting).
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
