# Leaf evals

Each `evals/<task>/case.yaml` is a Promptfoo test; most run across Claude Code, Codex
and Antigravity, while a few pin one harness for harness-specific hooks or hosted
adapters.
`leaf-dev eval run` builds the Leaf arms, turns the selected cases into a Promptfoo
config, and runs `promptfoo eval`; Promptfoo does the rest.

A folder here with a `promptfooconfig` of its own is an experiment, which its README
says how to run (`dev/AGENTS.md`, "Experiments"). Promptfoo applies its filters before
`beforeAll` and takes no providers from it, so an experiment whose setup produces its
tests runs that setup in its script, before Promptfoo. The commands below run the
cases.

```sh
pnpm install --frozen-lockfile
uv run leaf-dev eval run page-reads-at-every-width --harness claude-code
uv run leaf-dev eval run reading document/resume --harness codex
uv run leaf-dev eval run 'website-replies*' --harness codex --base -j 1
uv run leaf-dev eval run parent-keeps-leaf-responsive --harness claude-code --base
uv run leaf-dev eval run document --harness claude-code --harness codex --condition both --repeat 3
uv run leaf-dev eval run prompts/patch-review --harness antigravity --condition both
pnpm run eval:view
```

## Choosing what runs

- **Cases.** Each argument is a case name, glob, or `.yaml`/`.yml` case file
  path. A bare task (`document`) runs its primary case; `task/context`
  (`document/resume`) runs one of its named contexts declared under `variants`. A
  case file that declares only shared defaults and `variants` (without a top-level
  `vars.prompt` or `metadata.scenario`), such as `evals/prompts/case.yaml`, exposes
  only its `task/<name>` addresses. A case file outside `evals/` runs its case and
  variants under the file's name (its directory's name for a `case.yaml`), and
  `--from` takes the same path to grade them again; its `file://` references still
  resolve under `evals/`. No argument runs every task's primary case under `evals/`.
- **Arms.** `head`, the working tree, always runs. `--base` adds the merge base
  with `main` as a second arm, `base`, and `--base REF` adds that ref; put cases
  before it. An arm holds only the plugin payload, with no git history, so an agent
  can't look up another version of Leaf through it. The hosted `website-replies` experiment
  requires producer-owned hosted-turn diagnostics in each arm; an arm without
  them is refused before a native turn starts.
- **Harnesses.** `--harness claude-code`, `codex`, `antigravity` or `all` (repeatable),
  with no default. Author models use `MODELS` in `dev/leaf_dev/arms.py`; judging uses the
  separate `JUDGE_MODELS` pins. Runs on `--harness antigravity` alone default their text,
  screenshot, live and simulated-user agents to Antigravity; mixed runs use one shared
  judge and simulated-user instrument across all columns. Authorless cases
  (`reader_eval` calibrations and `providerOutput` controls) run once on `head` under
  the run's judge (`judge/<harness>`) instead of duplicating across `--harness` or
  `--base`. `--judge-harness HARNESS`
  overrides the judge harness on any run or `--from` regrade (for example
  `--from RUN --judge pair --judge-harness antigravity --model gemini-4-neon-xhigh`, or
  `--judge-harness codex` to cross-check with `JUDGE_MODELS["codex"]`). The
  hill-climbing playbook owns judge selection. `--model MODEL` overrides the author model
  (or the judge model when passed with `--from`), for example
  `--harness claude-code --model claude-fable-5-2`.
- **Conditions.** `--condition html` runs the plain HTML control on the tasks whose
  `metadata.conditions` declare one; `both` runs it beside Leaf. The control gets
  the same request, revisions and judge with no Leaf skill, runtime or widgets.
- **Prompt templates.** `prompts/<name>` runs one of the single-turn Leaf-vs-HTML
  authoring prompts declared as `variants` in `evals/prompts/case.yaml`, and
  `'prompts/*'` runs them all. Each runs through `authoring_eval` with no simulated
  follow-up phases or workflow judge, in 3–6 minutes per sample. Add new prompt templates
  as variants there, and pass any saved run to `--from RUN --judge discovery` or
  `--judge pair` when needed.
- **Promptfoo options.** Anything after the cases goes to `promptfoo eval`, such as
  `--repeat 3`, `-j 4` or `--filter-pattern`.

## Reading the results

Promptfoo prints a table with a row per test and a column per provider: a harness on
one arm (`claude-code/head`, `codex/base`, or `claude-code/html` for the HTML control).
Each assertion's `metric` is a named score, so a comparison reads per metric across
columns.

A complete authoring task has one final live quality judge. It returns `pass`, `defect`, or `insufficient_evidence`; native execution or invalid
judge output is `unscored`. Read
`gradingResult.componentResults[].metadata.authoring_grade` in saved results for
that status and its reason. Promptfoo's binary pass rate counts only `pass` as
passing, so its failure percentage is not a page-defect rate.

The judge explores disposable live copies of the final page and, where applicable,
the pages before the user's decision and final revision request, at the declared
window sizes. The page before that last request supplies the starting point for
judging what the revision preserves or changes. It chooses which controls, disclosures and scroll routes to inspect,
and reads screenshots it takes. The harness serves disposable page copies and
supplies the existing browser CLI; the judge opens and operates its own browser.
User and judge browsers grant clipboard access, so a page's Copy route can complete
in the headless shell as it does in the host browser.
The native agent stream and its screenshots retain the evidence. Report
screenshots show arrival only. Unvisited required content remains
insufficient evidence, while supported defects still fail when other parts remain
unobserved. The judge follows the requested output's scope. Where every page judged
is a Leaf page and one shows a workspace on arrival, the judge's task also carries
what `dev/leaf_dev/pane_readings.py` measured of each of its regions: how far it
scrolls and which Tab press reaches it. A pair judge
comparing Leaf with HTML gets none, so neither side alone carries measured defects.
The judgment's `metadata.judge.metadata.panes` keeps them.

## Viewports and saved samples

For the goal, task/model/viewport selection, sampling, improvement loop and
acceptance decisions, use the
[hill-climbing playbook](../.claude/skills/hill-climb-ui/SKILL.md).
This section describes the commands that execute a selected experiment.

`WINDOWS` in `dev/leaf_dev/browser.py` names the windows a run can open, and
`evals/workflows/eval.yaml` sets the default. Case definitions do not select
resolutions. Use `--viewport NAME` to choose another window; repeat the option to
inspect several sizes within each sample.
The first selected size drives the comment and decision journey. All selected
sizes reach the author's window preference, report captures and final judge.
Full workflows introduce that preference after the first draft; short authoring
cases include it in the initial request. This does not multiply author runs or
judges, but it changes the task the author must satisfy. To inspect another size
without changing that task, explore the saved sample with `--judge discovery` below.

```sh
uv run leaf-dev eval run patch-review --harness codex --condition both --viewport desktop
uv run leaf-dev eval run patch-review --harness codex --condition leaf --viewport short --repeat 1 -j 1
```

### Grade saved samples again

`leaf-dev eval run --from RUN` grades a retained run's saved outputs again without
rerunning their authors. Each saved output becomes a test in its original column,
graded by its case's assertions as this checkout states them, so a changed rubric,
check or judge can be measured on outputs that already exist. Repeat `--from` to
grade several runs together. CASE globs select cases from the saved runs, and
Promptfoo's options follow them as usual: each test's description ends with its
sample's directory name, so `--filter-pattern NAME` selects one sample, and
`--repeat 3` judges each sample three times to show the judge's own spread. The
options that choose what to author, such as `--base` and `--harness`, don't apply.

```sh
uv run leaf-dev eval run --from .tmp/eval/<run> page-reads-at-every-width/dashboard
```

The grading is a run like any other, in Promptfoo's store and viewer, with its
config and `results.json` in a new directory under `.tmp/eval/`. A judge that an
assertion runs keeps its evidence beside the sample, in a directory of its own, so
the earlier judge's stays. A result whose provider failed, such as an author that
did not complete, replays its error and stays ungraded, as it was the first time.
A case gone from the catalog has no current assertions to grade by. To read the
new grades in a report, render the grading run in place of the run it graded;
rendered together, each output appears once for each grading.

### Compare saved samples

`--judge pair` compares two provider columns of the saved runs, pairing each
task's Nth sample in one column with its Nth in the other, in the order the runs
and their results list them. Each pair is judged under every reader persona in
`evals/workflows/regrade.yaml` (`personas:`) and in both presentation orders, as
two tests per persona in a column named for both providers (pass Promptfoo's
`--filter-metadata persona=NAME` to run a single persona). A winner is counted
for a pair and persona only when both completed live judgments name it.
Decision controls are judged on the latest saved version before the decision;
final evidence, layout, comment responses and recorded decisions are judged on
the final revision. Both use the sample's original runtime. Each sample captures its task inputs, author phase order, comparison
phase roles and viewports before authoring in `comparison.json` and returned
diagnostics. Saved inputs remain authoritative if the catalog changes; the judge
methodology comes from the current checkout. Unlike task inputs fail the test.
Unverified required observation is insufficient evidence; a failed judge, or an
author that did not complete, leaves the pair unscored. A result that saved no
task at all, such as a provider timeout, is left out of the pairing.

```sh
uv run leaf-dev eval run --from .tmp/eval/<leaf-run> --from .tmp/eval/<html-run> --judge pair
```

Each sample's final rubric is its absolute-quality judgment. Pairwise grading
adds a relative comparison without rerunning the author. Each judgment's evidence
goes under `judgments/` in the new run, so judging the same samples again adds a
comparison rather than replacing one. Render the report from the judging run and
the runs it judged.

Single-turn `pair` judgments (`pair_single`, used for `prompts/*`) hide Leaf's session
and commenting chrome in the judge's browser context (`HIDE_SESSION_CHROME_SCRIPT` in
`dev/leaf_dev/eval_pages.py`) while leaving authored markup, themes, and in-page widgets
intact, so the judge compares presentation and in-page controls against plain HTML with
no live agent session behind the page. Multi-turn `arrangement_eval` tasks keep full Leaf
chrome visible and default to `--condition leaf` (with `--condition both` and
`--judge pair` available for multi-turn HTML comparisons); Leaf-only workflow suites
(`usability_eval`, `delivery_eval`, `website_eval`, `fork_eval`) run without HTML pairs.
Hiding session chrome is eval-only and applies only to `pair_single`: production Leaf
and every other judge (multi-turn or decision-task `pair`, `authoring`, `discovery`, and
`page_defects`) keep all Leaf chrome visible.

### Explore a saved sample

`--judge discovery` gives an agent each selected saved sample and its original
runtime. The agent chooses window sizes and interaction sequences from the focus,
which Promptfoo's `--var focus=TEXT` sets, and what it observes.

```sh
uv run leaf-dev eval run --from .tmp/eval/<run> --judge discovery --filter-pattern <sample-directory-name> --var focus='Explore short desktop windows and decision undo.'
```

Each test's assertion metadata keeps the judge's response as `judge`, with the
observations, viewport, reproduction steps, evidence, unverified work and a
proposed next check in its output, and the native traces and captures go under
`judgments/` in the new run. The test passes when the exploration finished,
whatever it found.

### Render a report

`leaf-dev eval report PAGE RUN...` replaces `PAGE/index.html` with one Leaf report
of the selected runs. Its Outputs view links every sample to its saved pages,
screenshots, checks and grading reasons, including failed attempts and unequal
repetitions. Task views collect the arms and saved phases; pairwise judgments and
exploratory observations retain their separate meanings. Mechanical checks alone
do not establish page quality.

The report reads the saved requests, runtimes and viewport dimensions. Short
authoring cases retain their final render-check captures and page in the same
result metadata as complete workflows. Missing evidence remains visible. Saved
Leaf pages export from disposable copies of those phases; local previews and
navigation work, while comments and agent submissions need a live session.
Plain HTML retains its authored files.

To open outputs and raw evidence in the browser, serve the report's `evidence/`
directory on a separate static origin and give its URL to the generator. Leaf's
page server continues to serve the report and screenshots. For example, replacing
`HOST` with the machine's browser-reachable hostname:

```sh
uv run leaf-dev eval report ~/.tmp/leaf/eval-comparison .tmp/eval/<run> --output-url http://HOST:57912
uv run python -m http.server 57912 --bind 0.0.0.0 --directory ~/.tmp/leaf/eval-comparison/evidence
```

Start the report with `bin/leaf server start ~/.tmp/leaf/eval-comparison` in another
terminal. Without `--output-url`, the report names exported files without linking
to an unavailable server. Regenerate the same report with additional run directories
to keep one entry point for a hill-climbing journey.

The browser's **Judge preferences** view reads each retained native pair judgment
and shows both presentation orders separately. Its five overall preference categories
are ordinal, not numerical quality scores or independent author replications. Only
pairs identified by their saved output metadata as one Leaf and one Plain HTML output
appear on the format axis; other pairs remain in the exact-outcome table. The
**Visual pairs** view beside it lists each matched Leaf and Plain HTML pair in one
table with its primary final-phase captures side by side and each output's
API-equivalent cost under the task title, ordered by verdict when pair judgments are
present. Saved-output views lead with the page and its saved copy, with earlier phases
and other captured sizes beneath it.

To prepend custom Leaf markup ahead of the generated **Outputs** browser, pass
`--review FILE` (starting with an `<h1>` and optional `<lf-tabs>`). Inside that file,
`<lf-eval-cite>` embeds retained artifacts and is replaced with standard Leaf elements:

- `output="RUN/SAMPLE[@PHASE]"` (optional `label`) — captures, saved-page link, and model.
- `before="RUN/SAMPLE" after="RUN/SAMPLE"` (optional `before-label`, `after-label`, `aligned`) — side-by-side outputs (`aligned` enables the wipe in `lf-shot` for identical-state pairs).
- `file="/absolute/path"` (optional `label`) — embeds an image or `.diff` in place, or links other files.
- `links` — renders inline links instead of captures/embeds.

A new report selects `ui`, `diff`, and `diagram`. On an existing page, the report keeps
the packages already selected and adds `diff` and `diagram`; run
`leaf page init PAGE --package NAME` before regenerating to change them.

`pnpm run eval:view` opens Promptfoo's diagnostic viewer on every run recorded on
this machine, each named by branch, commits and cases. It shows each sample's
output, assertion reasons, metadata, cost and tokens, and compares runs.

Authoring cases and complete tasks keep their evidence (prompts, native traces,
page directories) under `.tmp/eval/<run>/samples/`, one directory per sample, and
each sample's `metadata.work` names its directory. Original runtime arms are retained
under `arms/` for later live grading. A judged sample's screenshots are under
`screenshots/`, in a directory of the same name. `results.json` there holds the whole
run.

`.tmp/eval/<run>` is a link to the run, which lives in `$XDG_STATE_HOME/leaf-dev/eval/`.
The paths agents read and the records keep are in that directory, so they don't name
the branch, and samples and arms take random names, so they don't name the case or
arm either (`commands/eval/run.py` says why). The next `eval run` deletes a stored
run whose link is gone, so removing a worktree removes its runs.

### Recorded execution data

`results.json` is the run record, including its frozen Promptfoo configuration.
Each result's `provider.label` joins `config.providers[].label`; provider ids alone
are shared by multiple arms and models. That provider's `config` records the
requested author `model`, `harness`, `condition`, runtime `payload` and selected
`viewports`. When an executor records the model it runs in `response.metadata.model`
(as hosted `website_eval` does with `HOSTED_MODEL`), reports attribute the sample to
that recorded model; fixed-answer controls (`providerOutput`) and judge-only
calibrations (`reader_eval`) carry no author model. Reports read these saved values,
never the current model pins. A copied or recovered run index retains the provider
configurations its results name.

The result's `testCase.metadata` distinguishes `authoring` from an `executor` workflow.
`response.metadata.diagnostics.comparison.widths` records the
actual comparison dimensions in CSS pixels; selected viewport names in the provider
configuration remain distinct from those dimensions. Phase records hold the saved
pages, captures and native author traces. Each live judge's response records its own
model under `metadata.model`, separately from the author. `eval_records.py` reads
this identity for the report without introducing another stored representation.

Executor turns and live sessions allow six hours;
the outer workflow provider allows a day for multiple turns and artifact checks.
Elapsed time is diagnostic, separate from correctness. Promptfoo records
provider-call duration in `latencyMs`.
Native duration, where a workflow reports it, is unknown when its trace lacks
completion timing; it is never filled in as zero. A Leaf live session's existing
`eval_served` observation retains the active revision and event boundary beside its
observation time. This identifies an available candidate, not first HTTP response,
handoff or usability; HTML controls have no equivalent early revision history.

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
measured go in the commit that adds or changes it. `description` is the short task name
shown in reports (for example, "CSS cascade survey"); the case's address remains its ID
for selection and grouping.

Authoring cases get the files the asset pin holds under `evals/<case>/`
(`.config/leaf-assets.json`), such as captures, at their paths below that directory; a
file in this tree there is not copied. `metadata.files` names another task whose pinned
files a case takes instead.

A short case that needs real authoring declares `metadata.authoring: true`.
Its agent has native file and command tools, the path of a page to create, the
arm's launcher first on `PATH`, and a fresh workspace, home, temporary directory and
Leaf state for every sample. The agent initializes the page itself, so the packages it
selects, its theme among them, are part of what the case scores. Cite the staged files' paths in the prompt; the agent can open, register, crop or mark the
captures. Give a text fixture, such as a page's source, in the prompt itself. Ask it to
write the page.
`metadata.installed` lists package directories, relative to the repository, that
`leaf package install` adds to that Leaf state before the agent starts, as packages
the user installed on the machine.
Declaring `html` in `metadata.conditions` adds the plain HTML control, which gets
the same prompt without the Leaf skill prefix, an empty directory and the headless
Chrome path; its `page-valid` means the page loaded without script errors. A
case that declares more than one condition gives its judges each page on arrival
at the run's windows; a Leaf-only case also gives them the render check's screens.
Assertions grade the saved `index.html` for Leaf and the document after the browser
loads it for plain HTML. Both get `completed` and `page-valid` checks. For Leaf,
the executor independently runs `page check`, plain and with
`--render`, and keeps the page, native trace, reply, and check output under the
sample's evidence. A prompt may reuse a complete task's request by naming it, as
`file://<task>/request.md`. The selected `--viewport` sizes reach the author in its
request and determine the report captures; the render check retains its own wider
diagnostic sweep. A `python` assertion naming
`dev/leaf_dev/page_defects.py` grades the page by the defects its user would notice
at three widths, beside what the checks reported; its header says what it records,
and `page-reads-at-every-width` uses it. A visual `agent-rubric` can use `metadata.capture_evidence` to compare original
captures with registered page media, including cropped or marked images. Its
`exact_inputs` records computed source matches, leaving visual comparison to
transformed images. The judge can read only copied images under the run's
screenshot tree; the assertion
supplies authored HTML to identify the references, without the author's trace. A
widget bound to a data source, such as a patch view, draws text the HTML doesn't hold,
so a rubric about that text passes `metadata.page_data`, each bound source's value by
id, beside the HTML in its `transform`, as `findings-show-their-cases` does.

Authoring adds tool turns and a render check to each sample; `setup_seconds`,
native trace accounting and Promptfoo's `latencyMs` expose those costs
separately. Each sample has its own temp directory. Native tool permissions
match the complete-task executors: Codex allows native tools without approval;
Claude Code's sandbox keeps it out of shared temporary paths while
allowing its owned directories, as described under **Isolation and models**.

Internal instruction cases exercise developing Leaf itself;
`.claude/skills/developing-leaf/references/instruction-changes.md`, "Score an
instruction change", owns when to use one. An authoring case declaring
`metadata.instructions` (a source path in that arm) resolves and injects its contents
and source file location as system/developer context for every sample, retaining it as
`instructions.txt` beside its native trace. Shipped-skill cases instead let the agent
load its skill and references. Both kinds score the result against the task. Reading a named file is not a scored
requirement; native traces retain tool calls for diagnosing instruction loading.

Grader controls set `providerOutput` to a fixed answer and reuse the case's rubric,
with `not-llm-rubric` for an answer the judge should reject. Promptfoo skips agent
generation and grades that answer; `website-replies/grader-*` exercises
this path. These scores measure the judge, not the agent's behavior.

A complete task names `metadata.executor`, a `leaf_dev` Python module, and
`metadata.scenario`, a case in `workflows/<module-name>.yaml`. That YAML owns the
authored prompts, scenario inputs and native Promptfoo `assert` blocks, including
text `llm-rubric` and screenshot `agent-rubric` assertions. Complete authoring
tasks use one Python assertion, `regrade.py:authoring`, which runs the live judge
with the prompt under `authoring:` in `workflows/regrade.yaml`. Shared request files
and fixture data stay beside their tasks and are read by the executor.
A task's pinned assets are copied to the root of the agent's working directory
(`eval_cases.stage_task_files`), so `evals/<task>/captures/before.png` reaches the agent as
`captures/before.png`, and the task's prompt names it by that path.

Authoring cases and complete tasks run on the real clock. Once a calendar date that the task's work must meet or
schedule around has passed, such as a booking or a deadline, the agent stops to ask
about it: whether the booking still stands, or which year was meant. So their
fixtures and inputs leave such dates out, or, where the story needs one, name it
`{week_ahead}`, which `usability_eval` fills in a prompt or a round's text with the
date a week after the run. A relative phrase such as "a week from today" names two
dates whenever the user's day and the UTC day differ, and the agent asks which.

Python prepares fixtures, drives live chat turns or user input through the page,
and extracts evidence. Complete authoring tasks have only two execution
checks: the author completed all turns, and a final page exists. The one live
judge owns result correctness, including decision values and the requested
comment changes. The installed skill owns the author's review workflow; the harness does not
repeat render checks or run a separate decision-reading agent after every sample.
Other executors declare their execution facts in `expected_checks`. Semantic grading stays with Promptfoo: anything said
in prose, a reply or a passage on the page, goes to the text judge. A text rubric's
`transform` can hand the judge one entry of the response's `metadata.texts`, such
as one phase's reply or one paragraph, in place of the whole output. A screenshot executor lists captures beside the request
they answer and writes them to the supplied `shots` directory, the only place its
judge may read. `metadata.conditions` and `metadata.harnesses` restrict where it runs.

| Executor           | Runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `arrangement_eval` | One live author builds the page, receives the width preference and passage comment, and applies the browser user's decision; a scenario's `revision` then changes what the page is for, and `request` names another task whose request it starts from. Leaf uses its installed plugin and anchored comments; HTML uses chat and the page's copy route or a typed decision. Python retains the revisions, native traces, comparison screenshots and author accounting. One final live judge checks the outcome against its decision and revision starting points. `--from --judge pair` compares saved samples.                                                                                                                                                                                                                                               |
| `usability_eval`   | Seeded pages read, resumed and revised, and live handoffs where the driver posts user updates through the served page. One agent rubric judges the task from canonical page state, active markup, data, events, delivery envelopes and the full native trace. The driver retains exact input, turn and progress observations as metadata; it does not grade per-case tags, card counts or word ratios. Fixtures are in `usability/fixtures/`.                                                                                                                                                                                                                                                                                                                                                                                                                |
| `delivery_eval`    | Comments posted between turns and mid-turn through the shared live session. `parent-keeps-leaf-responsive` adds a repair task and consecutive comments. The response-times query retains exact first feedback, answers and missing observations at a fixed cutoff. The fixture checks the retained repair; semantic rubrics judge answers and the published result. A completed addressed reply checks thread closure separately from task correctness and page content. Native parent and worker traces are retained by the session.                                                                                                                                                                                                                                                                                                                        |
| `website_eval`     | Runs the arm's hosted App Server adapter and installed plugin on its configured model and reasoning effort. Asks a page question and a contextual follow-up, without requesting page construction. Reads the replies and progress messages the agent posted from the page log, and the adapter's private page diagnostics for native turn status and follower completion after cleanup. Checks successful turns, replies and an unchanged page; judges whether the answers and visible progress messages address the user.                                                                                                                                                                                                                                                                                                                                   |
| `reader_eval`      | Calibrates the screenshot judge: `dashboard/reader-seeded` and `reader-clean` each show it one triage board, with a seeded count defect or the correct count, and ask both whether the count matches the cards.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `fork_eval`        | Replays Leaf's conversation forks on short constructed conversations: `turn-end-check/*` for the turn-end check, `line-fork/*` for the line fork's progress message on a thread message, `summary-fork` for the fork beside it that summarizes a long thread. The arm's Leaf builds the page and session and writes the question; `claude -p --resume` answers it from the rendered transcript; the arm's Leaf takes the answer, and the score reads what it took, so an answer it refuses fails either fork. Turn-end items are matched to labels by the words they rest on, a labelled edit must remove the stale words from the page, and the text judge reads every item and change; the judge reads the progress message the line fork posted, the only answer a line fork gives, so that reading is the full score of any line case. Claude Code only. |

The responsiveness workload uses the same stream session as other live evals.
It does not force native compaction: that required a separate interactive driver,
and these cases do not establish compaction as the cause of reply delays.

`sidebar-page-at-900px` runs the complete authoring and render loop. The final live
judge assesses complete chronological reading, usable space, and access to checks and
navigation, including the cost of managing scroll positions in a short window.

### Choosing assertions and conditions

Grade the outcome the user sees with the lightest check that settles it. Where reading
the saved files or the checks' output settles it, use a Python or JavaScript assertion:
a shared one such as `draw_failures.py`, `page_defects.py` or `capture-pair.cjs`, or,
for a case that ships a widget package, `package_lint_check.py`, `widget_form.py` and a
check that operates the widget, such as `widget_rating.py`. Grade what needs judgment
with an `llm-rubric` over the saved HTML or an `agent-rubric` over the HTML and the
rendered screens in `metadata.capture_evidence`. Complete `arrangement_eval` tasks get
the live judge, `regrade.py:authoring`, from `workflows/arrangement_eval.yaml`; a short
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
usage and never an API key. On macOS, native authoring sessions use
`authoring_sandbox` in `dev/leaf_dev/sandbox.py` to isolate shared `/tmp` content and
host plugin payloads; their own `TMPDIR` holds scratch files. On Linux, Claude Code
sessions get a private `/tmp` and no host plugins from `linux_sandbox` in the same file,
which needs Bubblewrap (`leaf-dev setup` installs it); without it, samples share `/tmp`,
where one author can overwrite another's files. Each case has its own
directory of staged inputs. Codex authors run with web search and account connectors
(`apps`) off. Eval
defaults to serial provider calls and assertions for browser load. The decision round's
user agent drives the page with the pinned Playwright CLI from development dependencies.
`MODELS` in `dev/leaf_dev/arms.py` owns author and simulated-user
pins; `JUDGE_MODELS` owns quality judges independently; `MODEL_PRICES` holds list
rates ($/1M tokens) used to compute API-equivalent dollar cost on harnesses that do
not report `total_cost_usd` directly (Codex and Antigravity), keeping unpriced models
or missing usage unknown (`None`). Native Codex author turns
use `MODELS["codex"]`, with medium reasoning effort for author, live and pair turns.
Antigravity runs isolate `HOME` (sharing only the host's Keychain login) under macOS
`authoring_sandbox` with host plugin and rule paths denied; authors use
`MODELS["antigravity"]`, the simulated user uses `MODELS["user-antigravity"]`, and
judges use `JUDGE_MODELS["antigravity"]`. When `--judge-harness` is omitted on other or
mixed runs, final live, pair and static screenshot judges use `JUDGE_MODELS["codex"]`,
text grading uses the Codex judge pin for Codex-only runs and the Claude judge pin
otherwise, and the browser user runs on Codex with `MODELS["user"]`. Hosted response
cases instead read the model, reasoning effort and
instructions from each arm's website adapter, so they follow the deployed agent
configuration. They use the local login and adapter, without the Worker, container
or browser; `leaf-dev journey run website-adapter` and the website delivery checks
cover those boundaries. The `llm-rubric` judge grades text and opens nothing, except
that an Antigravity judge reads a prompt over `INLINE_PROMPT_BYTES` from one read-only
file. The screenshot judge
runs on the installed `codex` under a permission profile that lets it read the
run's `screenshots/` and no other file of the repository. Promptfoo counts a
judge's tokens but not its cost, so read its reason and recorded evidence. Complete
authoring judges instead use the pinned Playwright CLI and the existing Codex
agent runner to operate live copies. The judge has ordinary tool access and owns
browser setup and exploration; the harness retires its browser sessions when the
turn ends. Each judgment retains the native agent trace and screenshots under its
sample. Its task asks for rendered evidence, keeps exploratory choices distinct
from authored state and excludes expected verdicts. Run complete-task grading
serially (`-j 1`) to bound browser load.
Successful execution does not prove the judge understood every image. Read its
actions, screenshots and reasons before accepting a judgment.

Another judge may grade the same samples differently, so a judged difference is
partly the judge's. Pass `--judge-harness` and `--model` with `--from` to grade
saved samples again with another judge harness or model (across text rubrics,
static screenshot rubrics, live authoring judges, and `--judge pair|discovery`),
starting with the `dashboard/reader-*` calibration, on the original authored
pages and runtimes. When an Antigravity-only run defaults `--judge pair` to `antigravity`, re-run Leaf
losses with `--judge-harness codex` before acting on them. Because the pair rubrics in
`evals/workflows/regrade.yaml` do not excuse fixed or sticky chrome (including Leaf's
chrome in multi-turn `pair` and authored bars in `pair_single`), a second model
family separates shared defects from how one judge weighs fixed chrome against
layout and reload persistence, spending Codex quota only on the re-checked pairs.
Both live and pair judges receive each author's recorded decision handover alongside
the common task: the actual page events or copied/typed message can differ from the
prescribed decision summary. Those inputs establish what the final revision responds
to; they do not change the decision task the judge operates on the earlier page.

These cases score instruction use and the agent loop. `leaf-dev journey run` covers
plugin installation, discovery and hooks on each harness, and `leaf-dev site verify`
the website.

Benchmark runs are live-model development experiments, not release gates. Run a
selected case when changing its behavior, inspect its saved pages and judge evidence,
and repair mistakes in that loop. The tests of the eval wiring call no model and live
in `dev/tests/` (`dev/AGENTS.md`, "Tests", says how to run them).
