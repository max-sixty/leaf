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
  owner it replaces; Python modules are deleted once their last caller moves.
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
  - Dynamic Draft 2020-12 validator: `@cfworker/json-schema@4.2.0` (MIT, 0 deps, ~33 KB
    minified with the official Draft 2020-12 meta-schema, pure-JS sync, no `eval`;
    `4.2.0` is the first release with `$dynamicRef`/`$dynamicAnchor`, so `4.1.9` fails
    Draft 2020-12 meta-schema subschema recursion and recursive `$dynamicRef` tests —
    maintainer approved keeping the temporary 3-day `minimumReleaseAgeExclude` entry in
    `pnpm-workspace.yaml` until `2026-12-27`)
    resolved all three Gate 0 blockers (`$dynamicRef`/`$dynamicAnchor`, full Draft
    2020-12 meta-schema validation, and enforced formats) and passed all 143 real Leaf
    schemas across 22 registries, `kernel-registry.json`, and `state.schema.json` with
    0 false rejections. Shipped with Stage 2 `page reference` and `page inspect`.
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

### Fixed directly in TypeScript

- **`FileChanges` condition-variable observer (`src/leaf/log/file_changes.py`):**
  Replaced in `leaf page events --follow` with `FileSystem.watch(logPath)` merged with
  `Stream.tick("1 second")` and `Stream.mapAccumEffect` (~38 lines), keeping ~2 ms
  append latency on macOS even when `fseventsd` directory streams are exhausted.
- **`mcp_tool.py` grandchild pipe hang and stdin backpressure deadlock:** Fixed in
  `server/agents/mcp.ts` by jointly bounding child exit and stdout/stderr drains under
  the Codex deadline via Effect `ChildProcessSpawner`, so background grandchildren
  holding stdout open cannot outlive the tool timeout. `src/leaf/agents/mcp_tool.py`
  and Python's `mcp` CLI subcommand are deleted.
- **Bun 1.4.5 detached starter exit-0 hang:** Fixed by calling
  `process.exit(code || undefined)` after teardown in `server/platform/run-main.ts`.
  (Loopback `NO_PROXY=127.0.0.1` moves into `bin/leaf` when `page list` cuts over.)
- **`page_memory.py` global weakref-8 event cache:** Dropped in `leaf page events`; add
  scoped caching only when a live serving consumer measures a need.
- **`observation_log.py` error handling and filter bugs:** Fixed in
  `server/records/observations.ts` and `server/commands/page-observations.ts`:
  surface unreadable archive `PermissionError`, exit `0` on `EPIPE`,
  reject `24:00:00` and empty `--since ""` instead of accepting or ignoring them, and
  skip malformed JSON rows rather than crashing mid-stream.
- **`page list` / harness discovery quirks (`claims.py`, `sessions.py`, `harnesses/`):**
  Fixed in `server/storage/state-home.ts`, `server/storage/records.ts`,
  `server/agents/{sessions,harnesses,claims}.ts`, and `server/commands/page-list.ts`:
  bounded Antigravity HTTP response body reads under timeout, recovered from
  unreadable `claims/` directories (`PermissionDenied`), stripped unused legacy
  fields via minimal Effect `Schema.Struct` decoders, and cached per-process harness
  lookups via `Effect.cached` / `Cache.make` instead of repeating subprocess/SQLite
  probes per page.

### Marked to fix at cutover or later stages

- **`src/leaf/source/registry/schema.py` accidental `FormatChecker` quirks and `oneOf`
  tie-breaks:** Python's `FormatChecker()` accidentally registered `idn-email` and
  `idn-hostname` only because `httpx` pulled `idna`, fell back to Draft 3 naive `time`,
  checked `email` as `"@" in s`, and used heuristic `oneOf` tie-breaking. Replaced in
  Stage 2 (`server/source/schema.ts`) with `@cfworker/json-schema@4.2.0`, an explicit
  9-format `LEAF_FORMATS` allowlist (RFC 3339 `time`, real `email`, strict `date-time`,
  WHATWG `uri`, Unicode `regex`), and single-type-matched `oneOf`/`anyOf` descent
  (dropping same-type multi-branch ranking heuristics so same-type unions report the
  validator's standard `oneOf`/`anyOf` error).
- **`tests/in_page/*.py` (142 generated Python caller stubs) and monolithic browser
  fixtures:** Replace across `#10097` (Stages 2–4) with `playwright/test` fixtures and
  a generic zero-codegen `inPage<typeof Mod>` caller type-checked directly against
  `tests/in_page/*.ts`.
- **Bun 1.4.5 macOS file watch FSEvents exhaustion:** Bun 1.4.5 moved `fs.watch(file)`
  onto FSEvents, which can exhaust on loaded Macs and fall back to the 1-second tick.
  Acceptable for CLI `page events --follow`, but Stage 3 serving must not rely on
  Bun's file watch for its 100 ms cross-process append SLA.
- **Bare CLI group exit codes (`leaf page` exits `2` on stderr in Click vs `0` on
  stdout in `effect/cli`):** Audit before Stage 1 `bin/leaf` cutover whether any
  caller relies on exit `2` for bare command groups, or drop Click's exit-2 quirk and
  keep exit `0` + help.
- **Integers `> 2^53` in `page events` JSON lines:** JS `JSON.parse`/`JSON.stringify`
  rounds integers above `Number.MAX_SAFE_INTEGER`. Before cutover, check whether any
  Leaf event or payload uses 64-bit integer IDs; if needed, stream raw lines for
  `page events` instead of round-tripping through `JSON.parse`.
- **Persisted `Record` JSON Schema spelling (`build/browser/protocol-baseline.json`):**
  Python's hand-rolled `object_schema` dicts differ in spelling from Effect
  `Schema.toJsonSchemaDocument`. Re-seed `protocol-baseline.json` once per record when
  TypeScript takes ownership instead of carrying a permanent 130-line schema
  normalizer.
- **`bridge.py` custom binary framing (`struct.Struct(">cI")` + heartbeat threads):**
  Since `KEY` hashes the bridge file itself, replace the custom wire framing with a
  simpler Effect stream protocol in Stage 1E rather than porting `>cI` verbatim.
- **`state.schema.json` vs generated TS types:** Unify into one Effect `Schema` in
  Stage 3 once its Python consumers (`tests/interact_support.py`, `dev/leaf_dev/docs.py`)
  move.
- **Multi-record session/claim/service locking complexity (`sessions.py`, `claims.py`,
  `service.py`):** While porting Stage 1D–Stage 3, flag any record split or lock dance
  that exists only because of Python's threading/process layout and simplify once
  Python no longer shares those records.

## Staged plan

**Landing rule:** A server change lands on `main` when it switches its command in
`bin/leaf` and deletes the Python it replaces (where no other caller remains), in the
same PR. Before cutting any owner over, reconcile intervening commits to its `src/leaf/`
counterpart since implementation began, and count direct Python callers that bypass
`bin/leaf` (`bridge.py`, `handover_pass.py`, and the container's `/usr/local/bin/leaf`)
before deleting a module. Track **commands switched in `bin/leaf`** and **Python lines
deleted** per stage.

### Stage 1 — Storage, leases, harnesses, log, and first shipped commands

1. **Landed live commands (`leaf page events`, `leaf mcp`, `leaf page observations`,
   `leaf page list`):**
   - `leaf page events` and `leaf mcp`: `FileSystem.watch` +
     `Stream.tick("1 second")` + `Stream.mapAccumEffect` over `FileSystem.File`-backed
     `readTail`, and `McpServer.layerStdio` + `McpServer.addTool` with joint exit/drain
     deadline.
   - `leaf page observations` and `leaf page list`: `StateHome` `Context.Service`,
     `@<since>` typed `Record` readers, `HarnessReaders` (`Effect.cached` +
     `Cache.make`), sessions/claims readers, and `ObservationLog` archive/gzip tailing.
2. **Remaining Stage 1 streams:**
   - `#11300` (session/claim/harness writes: `leaf session set`, `leaf session list`,
     `leaf session-end`, `leaf --root`) and `page list`'s cutover are held until the
     simplified session/claim/service model is settled: `Sessions` and `Claims` as
     `Context.Service`s, a typed `Schema.Union` session owner, per-harness modules, and
     a `Schema`-derived MCP tool contract.
   - Sandbox bridge (reconsidering raw byte framing since `KEY` hashes the bridge file;
     lands when hooks and sandbox dispatch cut over).
   - `PageTransaction` locked appends, `events.jsonl` `FileLock`, and attempt
     idempotency land with Stage 2 admission when their first switched command consumes
     them.
3. **Distribution (Option A2) and first `bin/leaf` cutover (landed):**
   - Leaf's server runs from committed `server/*.ts` on host `bun >= 1.4.5` via
     Third-party code ships as generated, tree-shaken bundles under `server/vendor/`
     (`effect.js`, `parse5.js`, `tsconfig.json`, and `.LICENSES.txt`), built and
     verified by `build:browser` / `check:browser` and `dependency-bundles.mjs`. No
     first-party bundle is committed.
   - `bin/leaf` scans `$PATH:$HOME/.bun/bin` for `bun >= 1.4.5` upfront, bootstraps
     `.venv` via `uv sync` on first `--root` or `mcp` run, and dispatches `--root`,
     `mcp`, `page events`, and `page observations` (before `SANDBOX_RUNTIME`) to Bun.
     `src/leaf/agents/mcp_tool.py` and Python's `mcp` CLI subcommand are deleted;
     `page list` stays on Python until the unified session/claim/harness stage, and
     Python's `page events` and `page observations` handlers remain until container
     and Python test callers move.

### Stage 2 — Source parsing, registry, admission, pure folds, and TypeScript Playwright harness

- **Landed live commands (`leaf page reference`, `leaf page inspect`):**
  - Switched `bin/leaf` onto Bun (`server/main.ts` + `server/vendor/tsconfig.json`) for
    `page reference` and `page inspect`, both declared with `resultCommand` so `--help`
    ends with their printed Effect `Schema` (6 commands switched in `bin/leaf` total:
    `--root`, `mcp`, `page events`, `page inspect`, `page observations`,
    `page reference`).
  - Dynamic Draft 2020-12 validation settled on `@cfworker/json-schema@4.2.0` (the
    first release with `$dynamicRef`/`$dynamicAnchor`, with temporary 3-day
    `minimumReleaseAgeExclude` until `2026-12-27`), dropping `oneOf`/`anyOf`
    branch-ranking heuristics in `server/source/schema.ts` while keeping single
    type-matched field descent.
  - `leaf page reference` reads only registries, `widgets/`, data contracts, and
    `$instructions`, skipping unrelated CSS and `vendor/` validation (left to
    `page check` and `page inspect`). `leaf page inspect` keeps composed layer sheet
    totals (`server/source/layer-sheets.ts`, shared with Stage 2 package checks).
  - Pure-JS source readers (`parse5`, `@csstools/css-tokenizer`,
    `@csstools/css-parser-algorithms`, `acorn`, `markdown-it`, `markdown-it-task-lists`)
    vendored via `build/vendor.mjs` into `server/vendor/` and verified in `git archive
    HEAD` installs without `node_modules`.
  - Deleted Python `cmd_reference` / `require_candidate` (`src/leaf/source/vocabulary.py`),
    `cmd_inspect` (`src/leaf/serving/page_inspection.py`, keeping `inspect_artifact` for
    `http_routes.py`), and `tests/{model,process}/test_page_inspection.py` (keeping thin
    Click stubs in `cli.py` for `leaf page --help` / `test_product_page.py`).
- **Remaining Stage 2 scope:** Pure-JS file bindings, runtime bundling (reconciling
  `build/runtime-bundle.mjs` and `#11020`), data contracts (JMESPath), pure domain
  folds, event admission, revision activation, and static checks (reconciling `#11235`).
  Import `rank.ts` from `browser/runtime/lib/`. For `#10097`, the already-installed
  `playwright@1.66.0` ships `playwright/test` on Node 22+ with zero new dependencies.
- **Live consumers, CI, and exit checks:** Start the TypeScript Playwright test harness
  (`#10097`) wired into `.github/workflows/ci.yaml` (carrying test tiers, changed-test
  selection, flake tooling, and typed in-page module calls), running against both
  servers while serving ports. Port model tests for source, registry, admission, folds,
  and static checks; verify differential parity against Python across `examples/` and
  `docs/`. Leave `page init` and write commands on Python until Stage 3 supplies
  vendoring, hosting, agents, and render checks.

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
  and all remaining CLI commands (`page init`, write commands, hooks).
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

- **Scope of `dev/leaf_dev/` migration (lower priority, deferred to Stage 4):** Decide
  after the server, website, and `#10097` Playwright suite cut over whether to port
  all of `dev/leaf_dev/` to TypeScript to drop Python from the repository, or move only
  product-coupled tools and keep standalone analysis/eval scripts in Python calling
  `bin/leaf`.

**Settled:**

- Keep `leaf package run` supporting PEP 723 Python scripts (via optional host `uv`)
  and leave generalizing it to arbitrary executables or TypeScript scripts for Stage
  3–4. Keep one server process per page.
- **Distribution (Option A2) and `bin/leaf` refusals:** Ship committed `server/*.ts` run
  by host `bun >= 1.4.5` with generated, tree-shaken `server/vendor/` bundles +
  `server/vendor/tsconfig.json` via `--tsconfig-override` (no committed first-party
  `dist/leaf.mjs` and no compiled binaries). Keep `bin/leaf`'s five specific Bun
  refusal messages. Stages 1–3 require both `uv` and `bun`; Stage 4 drops `uv`.
- **Container CLI routing:** Route `worker/Dockerfile` through `bin/leaf` rather than
  `/usr/local/bin/leaf` so switched Python CLI handlers can be deleted per command
  without waiting for Stage 4.
- **Session/claim/service consolidation:** Simplify session, claim, and service records
  in one clean Stage 3 cut; keep `#11300` and `page list`'s `bin/leaf` cutover held
  until that cut lands.
- **Playwright `#10097` test triage:** Triage migrated browser and journey tests per
  batch from Batch 3E onward, listing any dropped tests and why in each PR.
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
  independent streams within a stage only after that stage's shared contracts land.
  No two builders edit one owner or unsettled contract.
- **Delete replaced code and tests in the same PR:** Every `#10097` Playwright PR
  deletes its replaced Python test files and any fixtures or imports `vulture` or
  `ruff` flags as dead, updating comments that named the deleted files. Before
  deleting a parametrized Python Firefox test, tag its TypeScript replacement with
  `@firefox` (run by `firefox-main` in `ci/test`) so main-push and pull-request
  Firefox coverage stays intact. Every `bin/leaf` command cutover deletes every Python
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
