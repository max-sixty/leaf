# Questions

**Questions** is the user's list of everything waiting on them. An asking widget records a
structured answer; a thread message with `--question` asks for words. Open every question
with nothing pre-selected, including your recommendation.

## What a question holds

Ask only about outcomes the user would notice, irreversible steps, and things only they
know or can permit. Settle everything else yourself and state what you chose.

Make each question self-contained so the user can decide without recalling chat or notes:
open with the concrete case (what happens now), state what each option does and costs in
that case (including your recommendation), verify what each option actually does before
asking, and gloss every PR, issue, or commit in the user's words (“Merging #431, the retry
for dropped uploads”).

State right above the options what a pick triggers and how far the work goes (“Once you
pick, I'll make the change with tests and leave it uncommitted”). Start implementation
only on a result the user can already judge; for a plan, hybrid, or unseen layout, put the
result on the page and ask again unless they already told you to build it.

Title each option by the result of choosing it—even when it changes nothing (“Keep
handwritten types”, not “Not now”)—writing in your own voice (“I” is you, “you” is the
user). Where options differ only in a value, state its cost once above them; put concise
attributes in `.lf-tag` chips (“2 days”), and only remaining consequences in prose. Mark
your advice with `lf-recommended` on the option's name, which draws the chip, order
options naturally along the subject (e.g. smallest to largest change) with a recommended
one in its natural place, and refer to options by title rather than position or letter.

Let the user judge options by their actual results rather than descriptions: for a
take-or-keep change, lead the group with one aligned comparison named for its sources
(“main”, “this branch”); for distinct visual/wording designs, show each option's picture,
wording, or diff inside the option in the same frame; leave non-visual refactors in words.
Vary only what the choice changes. Read `authoring-comparisons.md` for visual, interactive,
or blind comparisons.

## Asking and retiring

Match the control to the answer: a widget declaring `question` (such as `lf-options`) for
a choice, and a thread message with `--question` for words.

Time questions to minimize user effort: pair a quick follow-on with the decision it
depends on, hold questions that depend on an open answer, give independent proposals their
own choices beside their cases (batch only clear-cut ones and say why), and allow
multiple picks only when picks interact.

You start on each answer as it arrives, while the user is still on the next question. So
proposals are independent only where the work on each stands alone and can be taken back.
Where it can't be taken back, such as payments to make, or one answer changes what to do
about another, such as releases that ship in order, the user needs to settle all of their
answers before you act on any. Ask for those as one question whose widget sends every
answer with one press, such as a table with Done (`lf-table`) or a form, and keep each
item's case beside its answer.

Keep a question open until the user answers or withdraws it, or until it becomes moot
(then explain why). Retire a widget by removing it or adding `settled` (the log preserves
any prior answer). To ask an answered question again, follow the registry's `$invalidated`.

## On the page

Wrap each question—its premise, evidence, and widget—in an `<lf-group>` with a stable `id`
opening with a heading that asks the question. Questions and Threads take their name from
that heading, and pressing `q` jumps to the group's start:

```html
<lf-group id="material-q">
  <h2>Which material for the housing?</h2>
  <p>Aluminum costs three times as much and halves the weight.</p>
  <table id="material-weights">
    …
  </table>
  <lf-options id="material">…</lf-options>
</lf-group>
```

Put a board, draft or other control that the answer is about inside the question's group,
such as the board beside “Go in the board's order”. If the user changes it after
answering, Leaf asks the question again and tells you. Leave outside the group one the
answer doesn't rest on.

On a single-decision page, put the question on the opening screen after a line or two
stating your finding and recommendation, with the deciding comparison inside the group and
deeper supporting material (diagnosis, patches, logs) below, collapsed when long. On
multi-decision pages, place each question beside the entry or claim it concerns.

## Permission

Ask permission as an explicit choice between keeping things as they are and taking the
action, naming the exact action in the heading and what it covers in the prose:

```html
<lf-group id="publish-report-question">
  <h2>Publish this report to the team workspace?</h2>
  <p>The report shown above, including the revised cost estimate.</p>
  <lf-options id="publish-report">
    <lf-option id="publish-report-keep" label="Keep it private"
      ><strong>Keep it private</strong></lf-option
    >
    <lf-option id="publish-report-publish" label="Publish it to the team workspace"
      ><strong>Publish it to the team workspace</strong></lf-option
    >
  </lf-options>
</lf-group>
```

The answer persists across revisions and published versions. If the action or its evidence
changes enough to void it, ask again (`$invalidated`).
