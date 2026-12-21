---
name: developing-leaf
description: Develops Leaf itself from the current checkout, including its runtime, protocol, packages, UI exploration, page previews, and browser proof.
---

# Develop Leaf from this checkout

Follow the sections for the tasks your work includes and skip the rest: a fix to the
server's Python may need only "Read the owning contract" and "Land a change". `<root>`
is the repository root, three directories above this `SKILL.md`.

## Run `leaf`

A command goes to the Leaf that owns what it acts on (`src/leaf/session-lifetime.md`,
"Which Leaf runs a session"):

- **A page the session holds**, such as the page it talks to the user on, even when
  that page is about a change to Leaf: the session's own `leaf`, the copy its hooks
  run. In a session started normally, that is the bare `leaf` on `PATH`.
- **This checkout's runtime**: `uv run` from `<root>` for the tests and for `leaf-dev`,
  previews included, and `<root>/bin/leaf` for a `leaf` command on a preview, a fixture
  or another page that tests this branch. Link a checkout preview from the page you talk
  to the user on, as you would a dev server. In a checkout Worktrunk didn't create, run
  `uv run --frozen leaf-dev setup` before a `leaf-dev` command that drives a browser.

## Read the owning contract

A contract shared across modules or runtimes lives in a reference beside the Python
code that owns it; `<root>/src/AGENTS.md` lists them under "Protocol
references". To check what the code does, call it: `leaf` and `leaf_dev` are installed
editable, so `uv run python -c 'from leaf... import ...'` works as is. A tag's schema
is in the registry of the package that ships it:

```bash
jq 'select(has("lf-shot"))."lf-shot"' \
  browser/registry.json packages/*/registry.json
```

## Author or revise a page

Every authored Leaf source is a page: a site page under `docs/`, a shipped example or
fixture, a playground, or a page for this conversation. Before writing its content,
read completely the leaf skill of the Leaf that runs the page ("Run `leaf`"): the
session's own for a page the session holds, `<root>/skills/leaf/SKILL.md` for this
checkout's. Run its commands with that Leaf's `leaf`, and open its references beside the
skill. After a compaction, read it again before the page's next revision or handoff. A
brief for a subagent that writes the page names the content and the decisions to put to
the user, and leaves it to the skill to say how to pose them.

Markup and layout contracts change between commits with no protocol change, so serve
and check a page built in another checkout, such as a subagent's worktree, with that
checkout's launcher, and judge it against that checkout's instructions. The session's
hooks, its pages follower and the hooks module run the session's own copy of Leaf
whichever launcher you use. To try a change to them, run the agent journey ("Run the
agent journey") or `uv run leaf-dev journey session`, whose Claude Code loads this
checkout as its plugin.

## Prove and hand off a visible change

The user judges a visible change by using it, so before handoff, use it for their task
yourself, in the page and states they will see. Name the task and each step's visible
outcome before choosing checks, since a check proves only what it observes: seeing a
disclosure open doesn't show that the user can finish the task. Check:

- **What the user receives.** Open the exact URL you will hand over in a fresh browser
  context. A page's server keeps the runtime and layer it started with, unless it is a
  `leaf-dev preview`, which follows edits. Setup the user can't repeat belongs in the
  fixture.
- **Each route and state the change can reach**, such as a destination already open, an
  item hovered or targeted from the keyboard, a focus ring that layout might cover, a
  drag before release, the page before its modules draw, the printed page, the other
  color scheme, and a phone (`--viewport phone`; `browser/AGENTS.md`, "Leaf's
  interface").
- **What the reader needs in view** before and after each input. Reach each control with
  a Playwright hover or click, which refuses a control that something paints over, and
  check in the source that aligned positions come from a layout constraint or one shared
  dimension, since a screenshot can hide a half-pixel misalignment.

Three kinds of `leaf-dev` command make these checks, in place of a Playwright script,
scratch test or computed-style sweep of your own. Each one's `--help` and module header
give its options.

- **`uv run leaf-dev probe`** says where an element sits, what style it computes, or
  what holds focus after a key, on a page built from this working tree. A `--journey`
  file asserts the outcome of an important task with Playwright expectations, and
  `--state NAME` opens a state that `leaf-dev stills` already reaches.
- **`uv run leaf-dev stills`** crops each changed catalogue state into a before/after
  pair. It also lists each computed style that differs, with the declarations behind it,
  and each geometry fault the change adds, such as a focus ring that a clip cuts. Fix
  those faults before handoff. For a change to where a rule sits, such as its sheet,
  layer or selector, read the style lists as well as the crops: the corpus states cover
  every composed page. Where no state reaches a surface the change touches, add one to
  `STATES` (`dev/leaf_dev/states.py`).
- **A command for one surface**, such as `placement cards` for where thread cards
  stand, runs that surface through every case in a list it keeps. `leaf-dev --help`
  lists these commands.

Hand off the differences a still can show on one Leaf page, each as an `lf-shot` of its
stills crops with a sentence saying what changed, and link the page in the reply. Show a
difference once, in the state where it is clearest, and name the states that repeat it.
Add a dark-scheme or phone pair only where the change looks different there. For an
interaction or motion change, record the same journey on both versions
(`references/recordings.md`), or serve `preview --base` ("Compare checkout versions")
when the user needs to explore the change live. A live preview joins the pairs rather
than replacing them: link to the section it is about, and leave it running. Keep
screenshots, captures, recordings and raw output in `.tmp/`.

## Review a UI change

Whoever reviews a UI change, you or an independent reviewer, first uses the live
candidate for the user's task, by every route Leaf gives to each result, before reading
its code or the author's account. A reviewer's brief gives the task and the candidate
and asks for that pass first. An agent that has driven, measured or read the change
misses flaws a first look catches, so also give a fresh agent only the captures and the
user's request, and ask what looks wrong. For a theme or shared-control change, also run
`/ui-sweep`, following its "Review a design system" section.

## Land a change

`tests/AGENTS.md`, "Selecting checks", says what the landing gates run and what a
failure there means.

A failure on main, or one only a local run shows, needs someone fixing it. Tend files a
`tend-ci-cause` issue for each cause of a failed `ci` run on main, naming each failing
test (search by the test's full name), marks the issue with an eyes reaction while it
works, and links the issue from its fix. A local-only failure never reaches Tend. Look
for a pull request, Tend run, session or worktree (Codex's are under
`~/.codex/worktrees`) that is already fixing it. If there is none and the user you work
for maintains Leaf, start a local session for it.

## Tasks with their own reference

Read the file under this skill's `references/` when its task arises.

- **Preview a page**: `previews.md`, before you start, restart, drive or hand over a
  `uv run leaf-dev preview`, or serve a scratch page.
- **Compare checkout versions**: `previews.md`, "Compare checkout versions", to serve
  this checkout beside its merge base when a change can alter browser startup, or when
  the user needs to explore it live.
- **Run the agent journey**: `agent-journey.md`, for the `leaf-dev journey run` target a
  harness change needs, and for benchmarking replies or tracing one message.
- **Score an instruction change**: `instruction-changes.md`, before changing the
  instructions an authoring agent follows, or scoring a change as root `AGENTS.md` asks.
- **Record an interaction**: `recordings.md`, when an interaction depends on a sequence
  of inputs or changes over time.
- **Measure a removal**: `removals.md`, before proposing or making a removal or a
  consolidation, and during regular maintenance.
- **Explore an open design**: `explore-a-design.md`, to build the side-by-side choice
  root `AGENTS.md` asks for when the user is to choose among designs.
- **File or triage an issue**: `issues.md`, before filing, labelling, assigning or
  taking up a GitHub issue.
- **Add a check or guidance for the authoring agent**: `checks-and-guidance.md`, before
  adding or changing a rule, check, refusal or message that agent meets.
