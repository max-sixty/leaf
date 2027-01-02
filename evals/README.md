# Leaf evals

Each `evals/<task>/case.yaml` is a Promptfoo test; most run across Claude Code, Codex
and Antigravity, while a few pin one harness for harness-specific hooks or hosted
adapters. Pi authors a run that names it (`--harness pi`), on the host's Codex login.
`leaf-dev eval run` builds the Leaf arms, turns the selected cases into a Promptfoo
config, and runs `promptfoo eval`; Promptfoo does the rest. `--help` gives its options,
and the header of `dev/ts/commands/_eval/run.ts` says how a run is built.

A folder here with a `promptfooconfig` of its own is an experiment, which its README
says how to run (`dev/AGENTS.md`, "Experiments"). Promptfoo applies its filters before
`beforeAll` and takes no providers from it, so an experiment whose setup produces its
tests runs that setup in its script, before Promptfoo. The commands below run the
cases.

```sh
pnpm install --frozen-lockfile
dev/leaf-dev eval run page-reads-at-every-width --harness claude-code
dev/leaf-dev eval run reading usability/resume --harness codex
dev/leaf-dev eval run 'website-replies/visit-*' --harness codex --base -j 8
dev/leaf-dev eval run document --harness claude-code --harness codex --condition both --repeat 3
dev/leaf-dev eval run prompts/patch-review --harness antigravity --condition both
pnpm run eval:view
```

## Choosing what runs

- **Cases.** Each argument is a case name, glob, or `.yaml`/`.yml` case file
  path. A bare task (`document`) runs its primary case; `task/context`
  (`usability/resume`) runs one of its named contexts declared under `variants`. A case
  file outside `evals/` runs its case and variants under the file's name; its `file://`
  references still resolve under `evals/`. No argument runs every task's primary case
  under `evals/`.
- **Conditions.** `--condition html` runs the plain HTML control on the tasks whose
  `metadata.conditions` declare one; `both` runs it beside Leaf. The control gets
  the same request, revisions and judge with no Leaf skill, runtime or widgets.
- **Viewports.** `--viewport` sets the windows a page is captured and judged in. A
  short authoring case's author isn't told them: it gets the request alone, so a page made here
  can be compared with one made outside the harness from the same words, and a request
  whose reader is on a phone says so itself. An `arrangement` task's author is told, as the
  user's second message.
- **Promptfoo options.** Anything after the cases goes to `promptfoo eval`, such as
  `--repeat 3`, `-j 4` or `--filter-pattern`.

For the goal, task and model selection, sampling, improvement loop and acceptance
decisions, use the [hill-climbing playbook](../.claude/skills/hill-climb-ui/SKILL.md).

## Reading the results

Promptfoo prints a table with a row per test and a column per provider: a harness on
one arm (`claude-code/head`, `codex/base`, or `claude-code/html` for the HTML control).
Each assertion's `metric` is a named score, so a comparison reads per metric across
columns.

A complete authoring task has one final live quality judge. It returns `pass`, `defect`,
or `insufficient_evidence`; native execution or invalid judge output is `unscored`. Read
`gradingResult.componentResults[].metadata.authoring_grade` in saved results for
that status and its reason. Promptfoo's binary pass rate counts only `pass` as
passing, so its failure percentage is not a page-defect rate.

`.tmp/eval/<run>` links to the run. Its `results.json` holds the whole run, and
`samples/` holds each sample's evidence (prompts, native traces, page directories), in
the directory the sample's `metadata.work` names.

### Grade saved samples again

`leaf-dev eval run --from RUN` grades a retained run's saved outputs again without
rerunning their authors, by its cases' assertions as this checkout states them. Each
test's description ends with its sample's directory name, so `--filter-pattern NAME`
selects one sample, and `--repeat 3` judges each sample three times to show the judge's
own spread.

```sh
dev/leaf-dev eval run --from .tmp/eval/<run> page-reads-at-every-width/dashboard
dev/leaf-dev eval run --from .tmp/eval/<leaf-run> --from .tmp/eval/<html-run> --judge pair
dev/leaf-dev eval run --from .tmp/eval/<run> --judge discovery --filter-pattern <sample-directory-name> --var focus='Explore short desktop windows and decision undo.'
```

`dev/ts/commands/_eval/regrade.ts` says what each judge reads and how a pair is scored.

### Compare saved samples

`--judge pair` pairs each task's Nth sample in one provider column with its Nth in the
other. Single-turn `prompts/*` pairs hide Leaf's session and commenting chrome from the
judge; every other judge sees all of it.

### Render a report

`leaf-dev eval report PAGE RUN...` replaces `PAGE/index.html` with one Leaf report
of the selected runs. Render a grading run in place of the run it graded, since
rendered together, each output appears once for each grading, but a pair or discovery
run beside the runs it judged. To open outputs and raw evidence from the report, serve
its `evidence/` directory on a separate static origin:

```sh
dev/leaf-dev eval report ~/.tmp/leaf/eval-comparison .tmp/eval/<run> --output-url http://HOST:57912
python3 -m http.server 57912 --bind 0.0.0.0 --directory ~/.tmp/leaf/eval-comparison/evidence
```

To prepend custom Leaf markup ahead of the generated **Outputs** browser, pass
`--review FILE` (starting with an `<h1>` and optional `<lf-tabs>`). Inside that file,
`<lf-eval-cite>` embeds retained artifacts and is replaced with standard Leaf elements:

- `output="RUN/SAMPLE[@PHASE]"` (optional `label`) — captures, saved-page link, and model.
- `before="RUN/SAMPLE" after="RUN/SAMPLE"` (optional `before-label`, `after-label`, `aligned`) — side-by-side outputs (`aligned` shows an identical-state pair in one `lf-shot`).
- `file="/absolute/path"` (optional `label`) — embeds an image or `.diff` in place, or links other files.
- `links` — renders inline links instead of captures/embeds.

A new report selects `ui`, `diff`, and `diagram`. On an existing page, the report keeps
the packages already selected and adds `diff` and `diagram`; run
`leaf page init PAGE --package NAME` before regenerating to change them.

## Case format

A case runs in one of two modes and declares exactly one. An **authoring case**
(`metadata.authoring: true`) gives one agent native tools to write a page or package,
then grades the saved page, the `page check` and `package check` output, and the
rendered result. A **complete task** (`metadata.executor`) runs multi-turn revisions,
user feedback, delivery rounds or conversation forks. An outcome that a deterministic
check, lint or test can catch goes there instead of into a case.

The leading comment says what
situation the case reproduces and the failure it invites, `metadata.purpose` the behavior
it pins, and `metadata.tags` its area; where the case came from and what its runs
measured go in the commit that adds or changes it.

An authoring case's `metadata` may also declare:

- `files`: another task whose pinned files the case takes, instead of those the asset pin
  holds under `evals/<case>/` (`.config/leaf-assets.json`). Cite the staged files' paths
  in the prompt; a file in this tree there is not copied. Give a text fixture in the
  prompt itself unless the case starts from a seeded page or workspace (`seed`).
- `installed`: package directories, relative to the repository, that
  `leaf package install` adds before the agent starts, as packages the user installed on
  the machine.
- `seed`: an initial `reading` page and optional workspace staged before the agent
  starts (`html` names an HTML file under `evals/` published as revision 1; `workspace`
  names a directory under `evals/` copied into the author's working directory).
- `harnesses` and `conditions`: where it runs.

A prompt may reuse a complete task's request by naming it, as
`file://<task>/request.md`.

A rubric's `transform` hands the judge what the HTML doesn't hold:
`metadata.capture_evidence` compares original captures with registered page media, and
`metadata.page_data` is each bound source's value by id, for a widget that draws text
from a data source, as `findings-show-their-cases` does.

Grader controls set `providerOutput` to a fixed answer and reuse the case's rubric,
with `not-llm-rubric` for an answer the judge should reject, as `website-replies/grader-*`
do. These scores measure the judge, not the agent's behavior.

A `case.yaml` holds the cases of one mode and, for complete tasks, one executor, so an
address says what kind of run it starts. `usability/*` and `delivery/*` hold the
diagnostic sessions of the `usability` and `delivery` executors.

A complete task names `metadata.executor` (`arrangement`, `bun`, `delivery`, `fork`,
`usability` or `website`; `dev/ts/commands/_eval/scenario-provider.ts` maps each to the
module whose header says what it runs) and `metadata.scenario`, a case in
`workflows/<executor>_eval.yaml`. That YAML owns the authored prompts, scenario inputs and
native Promptfoo `assert` blocks. A `case.yaml` that names no scenario takes every one in
it, each under its own name, as `website-replies` does.

Authoring cases and complete tasks run on the real clock. Once a calendar date that the task's work must meet or
schedule around has passed, such as a booking or a deadline, the agent stops to ask
about it: whether the booking still stands, or which year was meant. So their
fixtures and inputs leave such dates out, or, where the story needs one, name it
`{week_ahead}`, which the `usability` executor fills in a prompt or a round's text with the
date a week after the run. A relative phrase such as "a week from today" names two
dates whenever the user's day and the UTC day differ, and the agent asks which.

### Choosing assertions and conditions

Grade the outcome the user sees with the lightest check that settles it. Where reading
the saved files or the checks' output settles it, use a JavaScript or TypeScript assertion:
a shared one such as `draw-failures.ts`, `page-defects.ts` or `capture-pair.cjs`, or,
for a case that ships a widget package, `package-lint.ts`, `widget-form.ts` and a
check that operates the widget, such as `widget-rating.ts`. Grade what needs judgment
with an `llm-rubric` over the saved HTML or an `agent-rubric` over the HTML and the
rendered screens in `metadata.capture_evidence`. Complete `arrangement` tasks get
the live judge, `regrade.ts:authoring`, from `workflows/arrangement_eval.yaml`; a short
authoring case uses it only for behavior neither the HTML nor the screens show, such as
whether a submitted choice reaches Leaf's page state rather than `localStorage`
(`workspace-header-is-one-row`).

Declare `conditions: [leaf, html]` on a case that compares Leaf with plain HTML on the
same task, as `document`, the `prompts/*` templates and `playground-tunes-what-ships`
do. A case that tests a Leaf rule or widget leaves `metadata.conditions` out and runs on
Leaf alone.

## Isolation and models

Every provider runs in a fresh workspace outside the repository, under a home of its
own using only the host's login, so runs spend the signed-in accounts'
usage and never an API key. `models` and `judge_models` in `dev/arms.json` pin the
author and judge models.

On Linux, only Claude Code's single turns get a `/tmp` of their own, through Bubblewrap,
which `leaf-dev setup` installs. Every other session there shares the machine's, so run
those with `-j 1`.

Run complete-task grading serially (`-j 1`) to bound browser load.
Successful execution does not prove the judge understood every image. Read its
actions, screenshots and reasons before accepting a judgment.

Another judge may grade the same samples differently, so a judged difference is
partly the judge's. Pass `--judge-harness` and `--model` with `--from` to grade
saved samples again with another judge harness or model. When an Antigravity-only run
defaults `--judge pair` to `antigravity`, re-run Leaf losses with `--judge-harness codex`
before acting on them: the pair rubrics do not excuse fixed or sticky chrome, and a
second model family separates shared defects from how one judge weighs it.
