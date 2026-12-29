# The `leaf-dev` package

`dev/` is Leaf's developer tooling: the code its commands and the eval harnesses
share, and the `leaf-dev` commands built on it.

Keep developer tools cheap to change: let a failed local run show what needs fixing
rather than defending an experiment like a product, and leave to Promptfoo what it
already does (the matrix, repetitions, concurrency, assertions and stored results),
writing code only for the agent and Leaf interactions being measured.

## Where tooling goes

Each mechanism has one home, so a new tool starts from the one that exists:

- A script agents keep rewriting, and any tooling CI, a hook or an alias runs, is a
  command. Commands go in `dev/ts/commands/<name>.ts` (invoked through `dev/leaf-dev`,
  with shared helpers in `dev/ts/lib/`). A group gathers the commands a developer reaches
  for together about one subject; a command used across subjects, such as `probe`, stands
  at the top. `setup` and what it imports run before `node_modules` exists, so they use
  only the dependencies `server/vendor/` bundles.
- One tool's mechanism, or one group's shared code, stays in its file or a
  `_<command>/` folder beside it; code two tools share is a module in `dev/ts/lib/`. Only
  the CLI and tests import a command module.
- Code a tool runs inside a page is a typed module in `dev/in_page/`, whose `AGENTS.md`
  says how to write one. `dev/scripts/` holds the untyped scripts: those a page runs
  that import nothing of Leaf's, and those another program loads by path.

A command is named for what it examines, so the code a new tool needs may sit in a
command whose name doesn't suggest it, or in a shared module. Before writing a
mechanism, search `dev/`, `evals/` and `server/` by the calls it has to make (the widget
whose markup it writes, the library it draws or measures with) rather than by name, and
move what you find into a module both tools import.

## Experiments

`leaf-dev eval run` runs the catalog of cases that score Leaf's shipped instructions
(`evals/README.md`). Any other question put to a model is an experiment: a folder under
`evals/` holding a Promptfoo config, its providers, graders and fixtures, and a README
saying how to run it and read the results, run by a `pnpm run eval:<name>` script, as
`evals/control-legibility/` is. A comparison is another provider in the config, never an
option on `eval run`, which would outlive the experiment. An experiment gets no
`leaf-dev` command of its own: a mechanism moves from its folder into `dev/`, with a
command if it runs on its own, when a second experiment needs it. An experiment's folder
and script stay while someone will run them again; once it has answered its question,
delete them, and have the pull request name the last commit that holds them.

No path an eval hands an author, fork or judge names the branch, task, case or arm,
since each describes the behavior under test and would prime every arm toward it
(`dev/ts/commands/_eval/run.ts`).

## Tests

Developer-tool tests call no model: `dev/ts/**/*.test.ts` run with `pnpm run test:dev`,
and the Node smoke tests in `dev/tests/node/` with `pnpm run test:dev-node`. Only CI's daily scheduled run
executes them, so a branch that changes a tool runs the relevant ones itself. Live-model
evals run separately through `leaf-dev eval run` or `pnpm run eval:<name>`. A benchmark
needs only a couple of smoke tests showing that a task reaches the agent and its result
reaches the grader.
