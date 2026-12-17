# On Me

On Me is the user's list of everything waiting on them. This file covers questions and
choices you put there: a widget records a structured answer, and a thread message with
`--obligation` asks for an answer in words. Recommending an answer leaves the decision to
the user. `conversation-loop.md`, "The On lists", covers non-widget requests and the
agent's own list.

## What a question holds

Make each question self-contained, so the user can decide from it alone, without
recalling the conversation or reading your notes. Say why the choice arises, what each
option leads to in a case the user can picture, and what each costs, including the one
you recommend, so they could reach your recommendation or turn it down for reasons the
question gives. Find out what an option does before asking. Beside each pull request,
issue, or commit the question mentions, describe what it does in words the user uses:
title its thread “Merging #431, the retry for dropped uploads”, rather than “Merging #431”.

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

When the user compares options on a page through controls they share, such as stepping
every option through the same states, select a playground package (`leaf package list`) to
ask with a playground—or pair a non-submitting exploratory playground with a choice widget
when each option needs its own rich prose.

When the page exists to compare approaches, ask the question in the title and headings
without prejudging it: develop each alternative to the same depth on the same example,
list its open questions, mark any recommendation as advice, and leave implementation
details until after the pick.

## Asking and retiring

Match the control to the answer: a widget declaring `awaits` (such as `lf-options`) for
choices or edits, and a thread message with `--obligation` for answers in words. Put the
widget where the question arises — in your reply for a thread question (`threads.md`, "Ask
for a pick"), or on the page for a recorded decision. Each asking widget puts one item on
On Me (a multi-step choice holds partial state until Done, and an empty selection can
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
`restated` to ask it again (`authoring-revisions.md`). For thread obligations, resolve the
thread (`conversation-loop.md`, "The On lists"). Keep a user request open until answered
or withdrawn; if you retire one yourself, state what made it unnecessary.

## On the page

Pressing `m` jumps to the question's named group and brings its start to the top of the
window, so wrap each question — premise, current state, shared evidence, and answering
widget — in a group declaring `reading-role: group` (such as `lf-group`) with a stable
`id` and an opening heading (or `<hgroup>`) asking the question. Leaf derives the
group's name for On Me and threads from that opening heading; add `label="…"` only when
there is no opening heading or On Me needs shorter wording (`label` isn't drawn; `page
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

On a quick-answer page, open with the question and collapse optional detail below it. On a
dashboard, review, or comparison, place a compact decision beside the top finding, in a
sticky sidebar that fits one screen without inner scrolling, or in a workspace or pane
`<footer>` (`page-layout.md`, "A workspace"). Keep taller or multi-part decisions in normal
flow, and place per-entry questions beside their entry or claim.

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

When the user edits a proposal and then approves or records it, approval must apply to
the submitted snapshot while later edits stay an unapproved working copy. A draft widget
and a separate choice widget record independent answers, so saving a new edit leaves an
earlier approval visibly selected. Instead, select a playground package
(`leaf package list`) and collect the editable fields and any accompanying choice in one
submitting form (such as `lf-playground` with a named `<textarea>`). Submitting records
all field values together:

```html
<lf-group id="notice-approval-question">
  <h2>Approve this status update for posting?</h2>
  <p>Recording saves the wording below without posting it.</p>
  <lf-playground id="notice-approval" submit-label="Record approved update">
    <label for="notice-body">Update wording</label>
    <textarea id="notice-body" name="notice" rows="5" required>
Scheduled maintenance is complete and all services are normal.</textarea>
    <lf-playground-output
      >Record this update without posting it: <output for="notice"></output
    ></lf-playground-output>
  </lf-playground>
</lf-group>
```

Read the submitted `values` in `leaf page state` for verbatim multi-line text.

Because every asking widget's answer is stored in the log under its `id`, unrelated edits
and stamps preserve it; if the action or evidence changes enough to invalidate permission,
explain the change and mark the changed widget or picked member `restated` before asking
again (`$restated`, `authoring-revisions.md`, "Honor user state"). A new stamp neither
asks for nor renews permission, nor reports that the permitted work ran.
