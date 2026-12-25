# Questions

Questions is the user's list of everything waiting on them. This file covers questions and
choices you put there: a widget records a structured answer, and a thread message with
`--question` asks for an answer in words. A question opens with nothing picked or ticked,
the answer you recommend included. `conversation-loop.md`, "Questions and Tasks", covers
non-widget requests and Tasks, your own list.

## What a question holds

Ask about outcomes the user would notice, steps that can't be undone, and what only they
know or can permit. Settle the rest yourself, and say what you chose.

Make each question self-contained, so the user can decide from it alone, without
recalling the conversation or reading your notes. Open with the case that raises the
choice: what someone does and sees today. Say what happens in that case under each
option and what each costs, including the one you recommend, so they could reach your
recommendation or turn it down for reasons the question gives. Find out what an option
does before asking. Beside each pull request, issue, or commit the question mentions,
describe what it does in words the user uses: title its thread “Merging #431, the retry
for dropped uploads”, rather than “Merging #431”.

Say above the options what you will do once the user answers, so they can tell before
pressing whether a pick starts work, and how far that work goes: “Once you pick, I'll make
the change with its tests and leave it uncommitted”, or “Your picks settle the plan;
then I'll ask here whether to build it”.

Each option is a result the user can pick, so its title says what choosing it does to
the subject, including keeping today's behavior: “Generate shared types” and “Keep
handwritten types”, rather than “Accept” and “Not now”. Write titles in your own voice
(“I” is you, “you” is the user: “Keep your wording”, not “Keep my wording”); keep quoted
text verbatim. Where options differ only in a value (such as retention length), state its
cost once above them so each title can be the whole option. Make options scannable via
short `.lf-tag` chips (a word or two, such as “2 days”), adding prose only for
consequences neither title nor chips show. Order options along the subject (such as
today's behavior to largest change) and keep that order in any comparison table or
labels; keep a recommended option in its natural place (see the asking widget's registry
entry for card titles, recommendation marks, and multi-column layout). Refer to options
in prose by title (“I'd keep handwritten types”) rather than position or letter.

Let the user judge each option by its result rather than a description of it, on plans
and work-item lists too: an operable interaction, a drawing of the arrangement or
mechanism in the same frame as the other options, a capture of today beside the change
with the fault marked, wording as it would appear, or a code diff before and after.
Leave non-visual choices (such as a refactor) in words, and vary only what the choice
changes. When comparing current behavior against a proposed change (accept-or-reject or
a recommended fix with alternatives), lead the question's group above the options with
one aligned comparison naming each side by its state, instead of splitting current and
proposed into separate option cards. Use a before-and-after capture pair when both
states are captured, or today's capture beside a concrete sketch when it is not built
yet. Keep alternative variants, diagnostic captures, and deeper tradeoffs out of that
primary view (`authoring-evidence.md`, "Interactive and visual evidence"), and show any
concrete visual downside visually rather than in prose alone. For distinct designs or
alternatives, put each option's own examples (its picture, capture table, or wording)
inside that option, where the user picks it, showing today in the option that keeps it
(or above the options when none does); give multi-capture option tables the same columns
in the same order (`authoring-evidence.md`, "Source files and media").

Where a choice turns only on which version looks or reads better, you can ask it blind, so
the user picks by eye rather than by what is new or what you would choose. Draw the same
example each way, title the options “The first” and “The second”, and say that one is
today's without saying which. Flip a coin for which comes first, since a user who knows
that today's usually does would see through it. Recommend nothing, give the new version's
cost above the options, and offer “No real difference”, which keeps today's. Nothing the
user can read, such as a caption or a picture's `alt`, should tell them apart. Once they
pick, say which was which.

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
for a pick"), or on the page for a recorded decision. Each asking widget puts one item in
Questions (a multi-step choice holds partial state until Done, and an empty selection can
still be complete).

Ask when it costs the user least: pair a quick follow-on question with the decision it
depends on (“Merge the retry fix? If so, delete its branch?”), and wait when later options
depend on an open answer. Give independent proposals their own accept/reject choices
beside their cases (a single batch choice works only for clear-cut proposals when it says
why each is clear-cut). Use a multi-pick control only when picks interact, such as a cap
on how many.

Retire a document question once it stops mattering by removing its widget or updating its
attributes so `awaits.when` stops matching (such as adding `settled` to `lf-options`;
the log keeps the user's pick). Mark a widget
`restated` to ask it again (`authoring-revisions.md`). For thread questions, resolve the
thread (`conversation-loop.md`, "Questions and Tasks"). Keep a user request open until
answered or withdrawn; if you retire one yourself, state what made it unnecessary.

## On the page

Pressing `q` jumps to the question's named group and brings its start to the top of the
window, so wrap each question — premise, current state, shared evidence, and answering
widget — in a group declaring `reading-role: group` (such as `lf-group`) with a stable
`id` and an opening heading (or `<hgroup>`) asking the question. Leaf derives the
group's name for Questions and Threads from that opening heading; add `label="…"` only when
there is no opening heading or Questions needs shorter wording (`label` isn't drawn; `page
check` refuses unnamed questions). Put concise shared evidence and its limits
beside or just before the control, and optional or lengthy detail after it:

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
comparison that settles it, such as what each option does to the failing case, so the
user can answer without scrolling. Put the working behind it, such as the diagnosis, the
patch or the log, below, collapsed when long. A compact decision can also stay in view
in a sticky sidebar that fits one screen without inner scrolling, or in a workspace or
pane `<footer>` (`page-layout.md`, "A workspace"). Keep taller or multi-part decisions
in normal flow, and place per-entry questions beside their entry or claim.

When evidence, option captures, or `across` cards need more than column width, put
`data-width` on that block (the `lf-options`, figure, or playground) so prose keeps the
column edge (`page-layout.md`, "Bounds and widths"). Crop option pictures to the region
that differs and scale them so options fit the window together; the reader can open each
`/media/…` image full size. Read the asking widget's own instructions for layout options
such as `across`.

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
