# Questions

Questions is the user's list of everything waiting on them. A widget there records a
structured answer, and a thread message with `--question` asks for an answer in words. A
question opens with nothing picked or ticked, the answer you recommend included.

## What a question holds

Ask about outcomes the user would notice, steps that can't be undone, and what only they
know or can permit. Settle the rest yourself, and say what you chose.

Make each question self-contained, so the user can decide from it alone, without
recalling the conversation or reading your notes. Open with the case that raises the
choice: what someone does and sees today. Say what happens in that case under each
option and what each costs, including the one you recommend, so they could reach your
recommendation or turn it down for reasons the question gives. Find out what an option
does before asking. Beside each pull request, issue, or commit the question mentions, say
what it does in words the user uses, as in “Merging #431, the retry for dropped uploads”.

Say above the options what you will do once the user answers, and how far that work goes,
so they can tell before pressing whether a pick starts work. Where they asked for a plan,
no pick starts it: “Your picks settle the plan; then I'll ask here whether to build it”.
Elsewhere, say what it starts: “Once you pick, I'll make the change with its tests and
leave it uncommitted”.

Each option is a result the user can pick, so its title says what choosing it does to
the subject, including keeping today's behavior: “Generate shared types” and “Keep
handwritten types”, rather than “Accept” and “Not now”. Write titles in your own voice
(“I” is you, “you” is the user). Where options differ only in a value, such as a retention
length, state its cost once above them. Put what a word or two can say in a short `.lf-tag`
chip (“2 days”), and only the consequences that neither title nor chips show in prose.
Mark an option you advise with the widget's recommendation attribute (such as
`recommended`), which draws a badge on the option. Order the options along the subject,
such as from today's behavior to the largest change, with a recommended one in its
natural place, and refer to them by title rather than by position or letter.

Let the user judge each option by its result rather than a description of it. Where the
question is whether to take a change, such as a fix you recommend, lead the group above
the options with one aligned comparison of the two results, such as the output each
prints, each named by its state (“main”, “this branch”), rather than splitting them
between the options. Where the options are distinct designs, show each one's picture,
wording or diff inside it, in the same frame as the others. Leave a non-visual choice,
such as a refactor, in words. Vary only what the choice changes. Where the user is to
compare approaches, designs, wordings or behavior, read `authoring-comparisons.md` too.

## Asking and retiring

Match the control to the answer: a widget declaring `question` (such as `lf-options`) for a
choice or an edit, and a thread message with `--question` for words. A question that
arises in a thread is asked in your reply there (`threads.md`, "Ask for a pick").

Ask when it costs the user least: pair a quick follow-on question with the decision it
depends on (“Merge the retry fix? If so, delete its branch?”), and wait when later options
depend on an open answer. Give independent proposals their own choices beside their cases;
one choice for a batch works only for clear-cut ones, and says why each is. Let the user
pick several at once only where the picks interact, such as a cap on how many.

Keep a question open until the user answers or withdraws it, or until it stops mattering,
and then say what made it unnecessary. Retire it by removing its widget, or by changing the
attributes its `question.when` reads so that it stops matching, such as adding `settled` to
an `lf-options` or dropping `required` from an `lf-draft`; the log keeps the user's answer.
Mark a widget `restated` to ask it again (`authoring-revisions.md`).

## On the page

Put each question, with its premise, its evidence and the widget that answers it, in a
group with a stable `id` that opens with a heading asking it. Questions and Threads take
its name from that heading, and pressing `q` brings the group's start to the top of the
window:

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

On a page that asks for one decision, ask it on the opening screen, after a line or two
saying what you found and, where you recommend an answer, which. Show in its group the
comparison that settles it, such as what each option does to the failing case, with its
limits, so the user can answer without scrolling. Put the working behind it, such as the diagnosis, the
patch or the log, below, collapsed when long. Place a question about one entry or claim
beside it.

## Permission

Ask permission for an action as a choice between keeping things as they are and taking the
action, with the exact action in the heading and what it rests on in the prose:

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

The answer stands through later edits and stamps. If the action or its evidence changes
enough to invalidate it, say what changed and mark the widget or the picked member
`restated` before asking again (`$restated`).
