# Effect server transition

Plan for replacing Leaf's Python server (`src/leaf/`) and hosted website server
(`worker/leaf_website/`) with TypeScript written in idiomatic Effect v4
(pinned in `package.json`) on Bun, cutting over commands incrementally on disk with
no cross-language RPC bridge, and moving the Playwright test suite to TypeScript
([#10097](https://github.com/max-sixty/leaf/issues/10097)) alongside the owners it
tests.

This note holds the goal, the core principles governing the migration, the Effect v4
and platform contracts, the aberrations and convoluted APIs found along the way, the
current state and remaining work, open maintainer decisions, and how the work runs. A
landing removes finished items from this file.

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
  no new TypeScript -> Python calls are added (the temporary calls still in `dev/ts/`
  are tracked under "Remaining TypeScript -> Python calls").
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
  Effect v4's own primitives (`FileSystem`, `Path`, `Stream`, `Schema`, `Equal`,
  `Scope`, `McpServer`, `ChildProcessSpawner`, `HttpApi`, `Cli`) directly rather than
  wrapping `node:*` in a facade or writing Effect-per-method shells. Enforce only
  acyclicity on `server/`, colocate `static readonly layer` on `Context.Service`
  classes, keep pure transforms as plain functions, and never land speculative modules
  ahead of their first live consumer.
- **No classes with mutable fields around `Effect.gen`.** Represent stateful Effect
  handles as scoped constructors (`Scope` + `Ref`) or plain records of functions rather
  than ported Python classes with `const self = this` / `{ self: this }`.
- **Playwright drivers are plain promises; Effect owns processes, scopes, and
  servers.** Keep Playwright page interaction helpers and state drivers as plain
  `async` functions taking a page/context, while Effect manages servers, child
  processes, leases, and `Scope` lifecycles around them.
- **A port whose Python stays behind doesn't land.** Move or delete the remaining
  callers first so a migration PR retires its Python owner instead of maintaining two
  copies.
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
`node_modules/effect/ai-docs/` for the pinned Effect v4 release (`package.json`). Only
Leaf-specific choices and verified platform details are listed here.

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

### Effect v4 and Bun platform contracts

- **Runtime entrypoints and signals:** `BunRuntime.runMain` handles only `SIGINT` and
  `SIGTERM`, while Leaf also unwinds leases on `SIGHUP` (`leases.release_on_termination`,
  `server_lifetime.exit_serving_on_signals`). Build Leaf's entrypoint with
  `Runtime.makeRunMain` covering `SIGINT`, `SIGTERM`, and `SIGHUP`.
- **Layers, fibers, and retention:** Effect v4 has no `Layer.scoped`; `Layer.effect`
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
- **Detached child handoff:** Leaf uses a one-way answer pipe and inherited lock
  descriptor (`--starter ANSWER LOCK`). Implement this directly with Effect's `ChildProcess.make` (`detached: true`, numeric `additionalFds` for the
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
  - Keep `server/serving/state.schema.json` and its generated type until its
    consumers (`tests/interact_support.py:_served_state_validator` and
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
- **Post-cutover Effect-idiom cleanup backlog:**
  - Fix the two remaining damaged-session-record paths that still read as "no session"
    (`server/agents/harnesses/claude-code.ts:622` and
    `server/agents/harnesses/codex.ts:204-205,230`); keep the deliberate `Effect.ignore`
    sites on wake and transaction paths.
  - Replace repeated inner `provide(...)` / `withFsPath(...)` wrappers (~200 sites)
    with `Effect.fn` trailing combinators.
  - Remove Python bit-exact JSON hashing in `server/source/data.ts` once historical
    stored-page verification clears.
  - Fold `hooks/scripts/background-watch.ts` into `leaf hook --watch`.
  - Consolidate repeated page reads behind a `PageStore` service, tighten `endServer`
    PID `SIGTERM` handling, and simplify `bigint` microsecond timestamps where
    `DateTime` suffices.
  - Consolidate `dev/ts/` onto one plain-promise Playwright helper library, deleting the
    ~105 string-compiled `asBrowserFn(...)` calls (`dev/tsconfig.json` already has DOM
    types), the Effect-wrapped copy of `inPage` (`dev/ts/lib/browser.ts`), duplicate
    focus-ring readers (`dev/ts/lib/rings.ts`, `tests/e2e/harness/rings.ts`,
    `dev/leaf_dev/rings.py`), and the two `as unknown as new (...)` constructors in
    `dev/ts/commands/_journey/shared.ts`.

## Current state and remaining work

**Landing rule:** Each migration PR switches its live consumer and deletes the Python
code and tests it replaces in the same PR. Keep differential parity against Python as a
one-time verification rather than a standing CI test in `test:server`.

### Landed runtime cutover

- `bin/leaf` runs all server, CLI, hook, render-check, and agent commands on host
  `bun >= 1.4.5` (`server/main.ts` with tree-shaken `server/vendor/` bundles and
  `server/vendor/tsconfig.json`, Option A2; no committed first-party bundle).
- `worker/server/` and `worker/Dockerfile` run the hosted website container on Bun,
  replacing `worker/leaf_website/`.
- `tests/process/`, standalone `tests/model/` tests (`test_site.py`,
  `test_playwright_trace_import.py`), and non-browser `tests/journeys/` run on Node /
  Bun Vitest; `tests/smoke/` runs on Playwright (`--project=smoke`, unconditionally on
  pull requests and in `.config/wt.toml`, and `--project=smoke-firefox` nightly);
  `tests/browser/` (`#10097`) is retired except for `#11950`; Journeys Batches A, B, C,
  and I (`#12083`, `#12095`, `#12090`, `#12098`) are landed, removing all `leaf_dev.docs`
  imports and `.venv` calls from `tests/e2e/`; non-PR Playwright suites run across
  sharded CI matrix jobs (`test-e2e`, `test-macos-e2e`, `test-firefox-e2e`) with
  `--global-timeout`, Linux `eatmydata`, and `leaf-dev suite profile` timing/budget
  reporting.
- `dev/ts/` replaces Python for `leaf-dev` `lint`, `effect-census`, `phone`, `suite`,
  `journey`, `preview`, `placement`, `stills`, `probe`, `words`, `generate`, `site`
  (`build`, `carry`, `demo`, `distribution`, `media`, `previews`, `verify`), and
  `leaf_assets`, with shared `dev/ts/lib/` modules (`docs`, `prompts`, `corpus`,
  `arms`, `visits`, `rings`, `ios-safari`, and all 406 UI states), `ExitStatusError`
  for quiet child exits, and server `Schema` decoding for `leaf` CLI output.
- `src/leaf/`, `.config/importlinter.ini`, and the Python server runtime dependencies
  in `pyproject.toml` are deleted (`[project] dependencies = []`, virtual workspace
  root with no build backend).

### Remaining TypeScript -> Python calls

No new TypeScript -> Python calls are added. The temporary calls still in the tree are
tracked for removal:

- Inline Pillow scripts in `dev/ts/commands/_site/demo.ts` and
  `dev/ts/commands/_site/previews.ts`.
- `#11950`'s `PREPARE_AUTHORED_SCRIPT` once `#11950` lands (scheduled for immediate
  replacement via typed `tests/e2e/leaf-host/` operations in Step 2 below).

### Temporary Python -> Bun `dev/ts/server-bridge.ts` sunset

`dev/ts/server-bridge.ts` exists only so unported `dev/leaf_dev/` and eval modules stop
importing `src/leaf/` ahead of `src/leaf/` deletion. Add no new actions to it; where
`bin/leaf` already answers the question, call `bin/leaf` (the one interface every arm
shares). Each remaining action deletes once its Python callers move:

- `media-refs` and `admit` (fixture caller): `dev/leaf_dev/page_fixtures.py` (retires
  with the remaining Python `marks` / `margin_entries` / eval callers).
- `prompts`, `complete-declarations`, `sample-events`: Python copies of
  `dev/leaf_dev/docs.py`, `prompts.py`, and `corpus.py` (delete in Step 2 below).
- `data-publication-path`: `dev/leaf_dev/commands/_bench/inputs.py` (`bench` cutover).
- `read-data` (`authoring_eval.py`), `read-reader` (`arrangement_eval.py`),
  `session-record` (`eval_antigravity.py`), `capture-anchor` (`usability_eval.py`),
  `hold-lease` and `admit` (`fork_eval.py`), and `admit-event` / `answer` / `history` /
  `look` / `page-text` / `antigravity-summary-busy`: `evals/` Python harness ports and
  `dev/leaf_dev/commands/eval/`.
- `page-claim`, `running-server`: `dev/tests/` only.

### Remaining Wave 3 and `#10097` order

1. **CI sharding and `#11950` first (freeze shared helpers until `#11950` lands):**
   Land sharded Playwright CI (`test-e2e`, `test-macos-e2e`, `test-firefox-e2e` with
   `--global-timeout`, Linux `eatmydata`, and Playwright timing/budget reporting in
   `leaf-dev suite profile`), and hold edits to shared test helpers
   (`tests/e2e/harness/`, `tests/e2e/browser/startup/helpers.ts`,
   `tests/render_harness.py`) until `#11950` merges.
2. **Eliminate inline `bun -e` bridges, non-browser Playwright sweeps, and dead Python
   copies:**
   Once `#11950` lands, replace all inline `bun -e` scripts (`PREPARE_AUTHORED_SCRIPT`,
   `tests/e2e/journeys/fixtures-helper.ts`, `takeWaitLease`, `contents.spec.ts`) with
   typed operations on the per-worker Bun `tests/e2e/leaf-host/` process; move the
   non-browser CLI sweeps (`interact-product.spec.ts`, 18 package checks in
   `widget-quality.spec.ts`) into a daily `dev/ts` Vitest suite (not `test:server`,
   which runs on every PR); stop `tests/e2e/browser/widgets/helpers.ts` from
   re-exporting `widgetFixture` through `startup/helpers.ts` (cutting its 82-spec
   fan-out); and delete the remaining Python copies of `dev/leaf_dev/docs.py`,
   `prompts.py`, `corpus.py`, `commands/site/verify.py`, and dead site-verification
   code (`dev/leaf_dev/website.py` / `dev/tests/{process,browser}/test_website_server.py`
   once verified covered by `dev/ts/commands/site.test.ts`).
3. **Unify `dev/ts/` onto one plain-promise Playwright library before more `dev/`
   ports:**
   Replace the ~105 string-compiled `asBrowserFn(...)` calls, the Effect-wrapped copy
   of `inPage`, the three duplicate ring readers, and the two `as unknown as new (...)`
   constructors in `dev/ts/commands/_journey/shared.ts` (plus its two `website.ts`
   callers) before porting `marks`, `margin_entries`, and `bench`.
4. **Resume remaining `tests/journeys/` batches under the merge-into-sibling rule:**
   Instead of creating twin `journeys/` files beside existing `browser/` specs, each
   batch's Triage Ledger assigns every Python test one measured outcome: already
   covered, moved to `tests/runtime/`, merged into its existing `browser/` sibling spec
   (measured `< 8 s`), or placed in `journeys/` only when measured `>= 8 s` or needing
   network. Drop internal shape assertions (literal z-indexes, DOM node identity) and
   never add inline `bun -e` scripts. Retire `tests/model/test_chrome_contracts.py`,
   `tests/model/test_suite_source.py`, `tests/conftest.py`'s `LEAF_COMMAND` wiring,
   `tests/render_harness.py`, `tests/interact_support.py`, and in-page Python caller
   codegen to take `pytest` off pull requests and `main-suite`.
5. **Finish `dev/leaf_dev/` ports:**
   Port `marks` + `margin_entries` as two data tables over one gallery runner, then
   `bench`, then prune unused `eval` cases and port what remains, retiring
   `dev/ts/server-bridge.ts` and keeping `dev/leaf_dev/commands/setup.py` only while
   fresh clones and worktree setup need Python to bootstrap Bun.

## Waiting on maintainer

_(No open maintainer decisions.)_

**Settled:**

- **Port `dev/leaf_dev/` to TypeScript (`dev/ts/`):** active — migrate `dev/leaf_dev/`
  incrementally where TypeScript brings value, retiring Python once the remaining
  `dev/` commands move.
- **Keep dual-stream CLI refusals:** preserve stdout refusal JSON (`#5964`) plus
  separate-stderr `leaf: <error>` (`#10526`, `fstat(1, 2)` / `LEAF_STDERR_APART`).
- **Relax error-wording parity in `dataVersion` and `server/source/registry.ts`:** hash
  error presence rather than runtime prose in `dataVersion`, and let
  `server/source/registry.ts` emit Effect's native Schema messages
  (`SchemaIssue.makeFormatterStandardSchemaV1()`) rather than inspecting internal
  Effect AST issue annotations.
- **Real triage on remaining `#10097` Playwright batches:** drop browser tests that
  only assert internal code shape, move unit-level assertions to `tests/runtime/`, and
  record every drop in each PR's Triage Ledger instead of porting 1:1.
- **Drop cross-version `other-version` state-home guard:** treat old Python state-home
  records as disposable (`AGENTS.md`, "Stage") and start the unified
  session/claim/service records cleanly at `@1`.
- **Narrow literal `import("playwright-core")` lazy allowlist:** allow literal
  `import("playwright-core")` in `build/vendor.mjs` (validated on original TypeScript
  inputs via `oxc-parser`), bundling `server/vendor/playwright-core.js` with zero load
  on CLI startup.
- `leaf package run` runs a package's `.ts` scripts on Leaf's own Bun and its PEP 723
  Python scripts through an optional host `uv`. Keep one server process per page.
- **Distribution (Option A2) and `bin/leaf` refusals:** Ship committed `server/*.ts` run
  by host `bun >= 1.4.5` with generated, tree-shaken `server/vendor/` bundles +
  `server/vendor/tsconfig.json` via `--tsconfig-override` (no committed first-party
  `dist/leaf.mjs` and no compiled binaries). Keep `bin/leaf`'s five specific Bun
  refusal messages.
- **CLI `--help` result schemas (`#11346`):** Every ported TypeScript CLI command uses
  `resultCommand` or `linesCommand` (`server/platform/command-result.ts`) so `--help`
  ends with the Effect `Schema` of what it prints.
- **Schema and linter scope calls:** Keep the temporary 3-day `minimumReleaseAgeExclude`
  for `@cfworker/json-schema@4.2.0` until `2026-12-27`; drop `oneOf`/`anyOf`
  branch-ranking heuristics in `server/source/schema.ts` while keeping single
  type-matched field descent; skip unrelated CSS and `vendor/` checks in `leaf page
  reference`; keep composed layer sheet totals in `leaf page inspect`.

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
  deletes its replaced Python test files, any fixtures only they used and any imports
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
- **Pre-push and pre-merge check gate:** Before pushing or merging a port, join with
  latest `main` and run `pnpm run check:server`, `pnpm run check:e2e`,
  `pnpm run check:dev`, and `wt lint`, confirming a clean working tree. Any change to a
  `dev/ts/` command also runs its matching `dev/tests/` file locally before landing,
  since only the daily CI run executes `dev-tests`.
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
