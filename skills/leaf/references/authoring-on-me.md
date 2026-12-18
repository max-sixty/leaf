# On Me

On Me is the user's list of everything waiting on them. This file covers questions and
choices you put there: a widget records a structured answer, and a thread message with
`--question` asks for an answer in words. Recommending an answer leaves the decision to
the user. `defaults.md`, "Ask the user", says when to ask, what a question holds and how
to show its options. `conversation-loop.md`, "The On lists", covers non-widget requests
and the agent's own list.

## Asking and retiring

An asking widget is one that declares `awaits`, such as `lf-options`, on the page or in a
thread message (`threads.md`, "Ask for a pick"). Each puts one item on On Me (a multi-step
choice holds partial state until Done, and an empty selection can still be complete).

Retire a document question once it stops mattering by removing its widget or updating its
attributes so `awaits.when` stops matching (such as adding `settled` to `lf-options`;
the log keeps the user's pick). Mark a widget
`restated` to ask it again (`authoring-revisions.md`). For thread questions, resolve the
thread (`conversation-loop.md`, "The On lists"). Keep a user request open until answered
or withdrawn; if you retire one yourself, state what made it unnecessary.

## On the page

Pressing `m` jumps to the question's named group and brings its start to the top of the
window, so wrap each question — premise, current state, shared evidence, and answering
widget — in a group declaring `reading-role: group` (such as `lf-group`) with a stable
`id` and an opening heading (or `<hgroup>`) asking the question. Leaf derives the
group's name for On Me and threads from that opening heading; add `label="…"` only when
there is no opening heading or On Me needs shorter wording (`label` isn't drawn; `page
check` refuses unnamed questions):

```html
<lf-group id="material-q">
  <h2>Which material for the housing?</h2>
  <p>Aluminium costs three times as much and halves the weight.</p>
  <table id="material-weights">
    …
  </table>
  <lf-options id="material">…</lf-options>
</lf-group>
```

When evidence, option captures, or `across` cards need more than column width, put
`data-width` on that block (the `lf-options`, figure, or playground) so prose keeps the
column edge (`page-layout.md`, "Bounds and widths"). Read the asking widget's own
instructions for layout options such as `across`.

## One answer in its question and on a board

When the user needs answers both beside their cases and together on a board, keep one
shared answer across both views as the board widget's instructions describe.

## Permission

Ask permission for an action as a choice between keeping things as they are and taking the
action, stating the exact action and backing evidence in the group's heading and prose:

```html
<lf-group id="publish-report-question">
  <h2>Publish this report to the team workspace?</h2>
  <p>The report shown above, including the revised cost estimate.</p>
  <lf-options id="publish-report" closed>
    <lf-option id="publish-report-keep" label="Keep it private"
      ><strong>Keep it private</strong></lf-option
    >
    <lf-option id="publish-report-publish" label="Publish it to the team workspace"
      ><strong>Publish it to the team workspace</strong></lf-option
    >
  </lf-options>
</lf-group>
```

Because every asking widget's answer is stored in the log under its `id`, unrelated edits
and stamps preserve it; if the action or evidence changes enough to invalidate permission,
explain the change and mark the changed widget or picked member `restated` before asking
again (`$restated`, `authoring-revisions.md`, "Honor user state"). A new stamp neither
asks for nor renews permission, nor reports that the permitted work ran.
