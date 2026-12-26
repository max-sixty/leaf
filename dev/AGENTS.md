# The `leaf-dev` package

`leaf_dev` is Leaf's developer tooling: the code the suite and the eval harnesses share,
and the `leaf-dev` commands built on it. Nothing in `src/` imports `leaf_dev`.

Keep developer tools cheap to change: let a failed local run show what needs fixing
rather than defending an experiment like a product, and leave to Promptfoo what it
already does (the matrix, repetitions, concurrency, assertions and stored results),
writing code only for the agent and Leaf interactions being measured.

## Where tooling goes

Each mechanism has one home, so a new tool starts from the one that exists:

- A script agents keep rewriting, and any tooling CI, a hook or an alias runs, is a
  command. New commands go in `dev/ts/commands/<name>.ts` (invoked through
  `dev/leaf-dev` or `uv run leaf-dev`, with shared TypeScript helpers in `dev/ts/lib/`);
  existing Python commands and groups remain in `dev/leaf_dev/commands/` until migrated
  (`cli.py` lists both). A group gathers the commands a developer reaches for together
  about one subject; a command used across subjects, such as `probe`, stands at the top.
- One tool's mechanism stays in its file or a `_<command>/` package beside it; one
  group's shared code is the group's `_name.py`; code two tools share is a module
  beside `cli.py`, imported normally, never through `sys.path`, `PYTHONPATH` or a file
  path. Only the CLI and tests import a command module.

A command is named for what it examines, so the code a new tool needs may sit in a
command whose name doesn't suggest it, or in a shared module (page directories in
`dev/ts/lib/page-fixtures.ts` and `page_fixtures.py`, the browser in
`dev/ts/lib/browser.ts` and `browser.py`, subprocesses in `dev/ts/lib/process.ts`,
arms in `dev/ts/lib/arms.ts` and `arms.py`, visits and catalogue states in
`dev/ts/lib/visits.ts`, `dev/ts/lib/states/`, `visits.py`, and `states.py`, a Leaf page
of captures in `gallery.py`). Before writing a mechanism,
search `dev/`, `evals/` and `server/` by
the calls it has to make (the widget whose markup it writes, the library it draws or
measures with) rather than by name, and move what you find into a module both tools
import.

## Experiments

`leaf-dev eval run` runs the catalog of cases that score Leaf's shipped instructions
(`evals/README.md`). Any other question put to a model is an experiment: a folder under
`evals/` holding a Promptfoo config, its providers, graders and fixtures, and a README
saying how to run it and read the results, run by a `pnpm run eval:<name>` script, as
`evals/control-legibility/` is. A comparison is another provider in the config, never an
option on `eval run`, which would outlive the experiment. An experiment gets no
`leaf-dev` command of its own: a mechanism moves from its folder into `leaf_dev`, with a
command if it runs on its own, when a second experiment needs it. An experiment's folder
and script stay while someone will run them again; once it has answered its question,
delete them, and have the pull request name the last commit that holds them.

No path an eval hands an author, fork or judge names the branch, task, case or arm,
since each describes the behavior under test and would prime every arm toward it
(`commands/eval/run.py`).

## Tests

Developer-tool tests live in `dev/tests/` and `dev/ts/**/*.test.ts` and call no model:
Python tests run with `uv run pytest dev/tests/<file> -n0`, TypeScript tests run with
`pnpm run test:dev` (and commands via `dev/leaf-dev`), and Node smoke tests under
`dev/tests/node/` run with `pnpm run test:dev-node`. Only CI's daily scheduled run executes them, so a branch that changes a
tool runs the relevant ones itself. Live-model evals run separately through `leaf-dev
eval run` or `pnpm run eval:<name>`. A benchmark needs only a couple of smoke tests
showing that a task reaches the agent and its result reaches the grader.
