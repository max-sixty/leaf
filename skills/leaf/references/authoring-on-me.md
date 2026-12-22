# On Me

On Me is the user's list of everything waiting on them. This file covers questions and
choices you put there: a widget records a structured answer, and a thread message with
`--question` asks for an answer in words. Recommending an answer leaves the decision to
the user. `conversation-loop.md`, "The On lists", covers non-widget requests and the
agent's own list.

## What a question holds

Say why the choice arises, what each option would change in a case the user can picture,
and what it costs, with the code's names, line counts and timings behind a disclosure.
Name a pull request, issue or commit by what it does as well as its number: “Merge #431,
the retry for dropped uploads?”, rather than “Merge #431?”. `leaf page reference <page>
lf-options lf-option` says which choices to ask about and when, how to find out what an
option does, and how to title, recommend and arrange the options.

Let the user judge each option by its result rather than a description of it, whether
the change shows on a screen or only in how the code behaves: something to operate, a
drawing of what happens under each option in the same case, a capture, the wording as it
would appear, or a diff for someone who works in that code. Put each option's own picture
inside that option, and vary only what the choice changes.

When comparing current behavior against a proposed change (accept-or-reject or a
recommended fix with alternatives), lead the question's group above the options with one
aligned comparison naming each side by its state, instead of splitting current and
proposed into separate option cards. Use a before-and-after capture pair when both states
are captured, or today's capture beside a concrete sketch when it is not built yet. Keep
alternative variants, diagnostic captures, and deeper tradeoffs out of that primary view,
and show any concrete visual downside visually rather than in prose alone.

When the user tries the options by operating them, such as stepping each through the same
states or dragging a width across a threshold, let the control that tries an option also
record the pick: ask with a playground (`leaf package list`), whose fields are the pick and
whose local controls change only the scene, such as a width or a colour scheme. A separate
choice widget beside those controls makes the user select each option twice, and the
preview can then show one option while the record holds another. So when you make an
existing question's comparison interactive, move the question into the playground under
the same id rather than adding controls beside its choice widget.

When the page exists to compare approaches, ask the question in the title and headings
without prejudging it: develop each alternative to the same depth on the same example,
list its open questions, mark any recommendation as advice, and leave implementation
details until after the pick.

## Asking and retiring

Match the control to the answer: a widget declaring `awaits` (such as `lf-options`) for
choices or edits, and a thread message with `--question` for answers in words. Put the
widget where the question arises — in your reply for a thread question (`threads.md`, "Ask
for a pick"), or on the page for a recorded decision. Each asking widget puts one item on
On Me (a multi-step choice holds partial state until Done, and an empty selection can
still be complete).

Give independent proposals their own accept/reject choices beside their cases (a single
batch choice works only for clear-cut proposals when it says why each is clear-cut). Use
a multi-pick control only when picks interact, such as a cap on how many.

Retire a document question once it stops mattering by removing its widget or updating its
attributes so `awaits.when` stops matching (such as adding `settled` to `lf-options`;
the log keeps the user's pick). Mark a widget
`restated` to ask it again (`authoring-revisions.md`). For thread questions, resolve the
thread (`conversation-loop.md`, "The On lists"). Keep a user request open until answered
or withdrawn; if you retire one yourself, state what made it unnecessary.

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
