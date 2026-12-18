# Defaults

Leaf's defaults for how a page reads and works, what the conversation around it is like,
and which parts to pick for a job. Follow each one unless the user wants something else
(`SKILL.md`, "Follow the user's preferences"), since Leaf works as well another way.

## Choose the parts

Use the strengths of the web and of Leaf together. Choose the level for each part
(`SKILL.md`, "What Leaf gives you") by what it gives the user and what it takes to build.
Look first for a widget that does the job: it can give the reader a place to comment on a
single data point or a way to send you a decision. Where none fits the design, your own
HTML and CSS are better than a widget bent to it.

### Theme

Select the packages that serve the page. Select `ui` for operational
pages (dashboards, queues, tools) and technical reviews led by benchmarks, comparisons, or
diagrams; select `reading` for prose-led narratives, essays, and editorial reports; or
omit a theme when the page carries its own design (`page-authoring.md`, "Style the page").

### Layout

- **The whole page**: `layout-column` suits prose-led documents with a reading measure and
  room for wide figures; `layout-workspace` suits dashboards and tools with independently
  scrolling regions and a pinned header and footer. Use a Layout where one fits; otherwise
  leave `main` without one and write your own grid, flex, sticky or scrolling rules, as on
  any page: a checklist that stays beside a log is a grid with a sticky `aside`. For wide
  comparisons, charts, or diagrams, write your own wider layout, or stay on `layout-column`
  and give them `data-width="available"`, which also suits boards, large drawings, or
  playgrounds. `data-width="wide"` suits an `lf-code` listing or 3 option cards
  (`page-layout.md`, "Bounds and widths").
- **The rail**: Leave `data-rail` off `body` by default, and reserve `right` for
  custom-layout prose or review pages that intentionally give up ~120px of viewport width
  for a margin strip (`page-layout.md`, "The rail and the margin").
- **Scrolling**: Share one page scroll by default; add bounded regions only when
  independent scroll positions help the task, preserving reading place and input as
  content grows.
- **Page views**: Put the page's title in `<header>` directly before the view set, and the
  lede in the first view. Give each view its own heading. When every view is a reading
  column under a top bar, let the title, tabs, and prose share one left edge; where views
  hold `wide` or `available` blocks, let the title row and view bar span the window above
  them (`page-layout.md`, "Page views", has the markup for each).
- **A workspace's regions**: Keep shared context concise enough to leave the working
  regions usable, placing region-specific explanation with its subject. Keep each region's
  primary evidence and active decision visible on a ~720px-tall laptop window. Put
  secondary material, such as a report or open-items list, in a view of its own rather
  than splitting the window's height with it (`page-layout.md`, "A workspace").
- **A queue of items decided one at a time**: Make a workspace's body a side-list view
  holder (such as `lf-tabs list="side"` with an `lf-tab` per item) and place a tally widget
  (such as `lf-tally`) in the header, so Leaf tracks open questions and remaining counts
  automatically. Where the user prefers taking one item at a time without a list, use a
  column page holding a card deck.

### A widget for the job

- **Text files or quoted passages the user comments on**: a text document widget,
  previewing Markdown with its source a tab away. When the user should edit a bound file
  directly, select a file-editor package and pair its editor with the text document.
- **A list the reader can search and filter by fields**: a widget such as `lf-filter`.
- **Controls that change what a preview shows**, such as a state, a width or a scene to
  step through: a playground, whose fields also record the pick when the preview compares
  a question's options ("Show the options").
- **A running system's readings**: a selected package's widget where its data contract
  fits them, as the monitoring package's `lf-metric` draws a reading's number, bar or
  sparkline. Declare a contract or widget of your own only where no package's fits.
- **Working widgets to try, or a live practice page**, on the page or in a thread message:
  a live sample, such as `lf-sample` (`live-samples.md`).
- **Recent changes on a page several people revisit**, such as a working board or long
  review: an activity feed, such as `lf-activity`.

## Write the page

What would make this page exceptionally useful to the person opening it?
Someone choosing a typeface could try each face on their own words at the
size they’ll print them. Someone checking a service all day needs to spot
the one thing that changed without hunting for it each time.

Give that experience the best space on the page. Keep titles, introductions,
callouts, and navigation compact so the first screen on desktop shows the
main finding, visual, comparison, or decision controls. Choose type,
colour, spacing and tone that belong to the subject. A draft or screenshot can
tell you exactly what the page must hold while leaving its whole design open.

### Show the subject

Give people the thing they came to judge. Let them try a proposed interaction,
see a change on a real example, or read the exact words in question. A drawing
can make a relationship apparent that would take paragraphs to explain. A few
well-chosen words can make a drawing unnecessary.

Arrange the page around the comparisons people make. What should they see
together? What should hold still as they change one thing? Let them see the
effect where they act, and make it clear which action sends you an answer.
For a decision you need to receive, see "Ask the user". A control for exploring
the page can stay local.

### Show what a claim rests on

Let the reader check a claim on the spot. Show the decisive case or source
lines beside it, in context. Keep the supporting material on the page, a
disclosure away when long. When size or privacy prevents that, say how to
reach the rest. Quote sources faithfully, distinguish illustrative material
from observations, and check calculations and units against the inputs.
Call out conflicts in the evidence.

### Reading cost

Give someone arriving now enough to act or understand the result, including
any caveat that could change their mind. Let someone scanning the headings
find the result they need. What would they have to remember across a
scroll or a click? Weigh that cost against the attention a detail takes
when it stays in view.

Keep the `<title>` to a few words, about 24 characters, so a browser tab shows it whole,
and put the full headline or question in `<h1>`.

Link each pull request, issue, commit, URL, and file or source line with a known
destination in every section, decision and reply that names it. The user reaches each
of those on its own, from the contents or On Me, and opens what it names from there to
check it.

### Controls and motion

Where a widget or the page's CSS adds controls or motion, keep the controls few and
quiet: show only needed evidence and actions, and omit unrequested toolbar toggles.
Visual treatment carries meaning, and motion is brief and orienting. Put full text of
truncated labels in `title`, unless the element has a Leaf tooltip.

## Show evidence

### Captures

Capture an existing interface with enough surrounding background to keep its shadow,
cropped or marked on the point without slicing text. Show a visual change between two
versions as a before-and-after capture pair taken at the same viewport (follow the pair
widget's instructions), inspecting both images before writing prose or `alt`. For small
changes, open the pair cropped to the subject. When a change also has secondary variants,
edge cases, or diagnostic captures at another viewport, keep the primary pair
unobstructed and place extra comparisons or captures in a clearly titled `<details>`
disclosure or companion tab rather than flattening every capture into one grid or table.

Keep each capture in its own image file rather than stitching captures together. For a
uniform matrix of captures that isn't a version-to-version diff (such as moments of a
journey, or one state across widths and colour schemes), default to a `<table>` with one
capture per cell, `<th scope="col">` and `<th scope="row">` headers, an `id` on each
`<img>` (`page-authoring.md`, "Stable anchors"), and compared captures in adjacent cells
so shifts show directly.

### Figures, logs and edits

Choose a figure by the relationship the reader needs to see. A chart can
show a pattern across many values while a table serves exact lookup. A
diagram package can lay out a network for you. For a drawing where placement
carries meaning, use an inline SVG, such as `svg.lf-drawing` (`authoring-evidence.md`,
"Drawings").

Keep logs plain, with no `language-…` class. When a claim or decision turns on an edit,
show the exact patch beside its explanation, following the patch widget's instructions.

### Recordings

Use a recording for a fixed demo and a live widget when the user should operate it. Import
Playwright browser journeys as traces rather than videos so the user can step and comment
per action (`authoring-evidence.md`, "Source files and media", has the import).

## Ask the user

### When and where to ask

Match the control to the answer: a widget declaring `awaits` (such as `lf-options`) for
choices or edits, and a thread message with `--question` for answers in words. Put the
widget where the question arises: in your reply for a thread question, or on the page
for a recorded decision. Where the page should record a thread question's answer, or the
question needs column-width evidence, ask it on the page and link it from the reply.
Open a thread when the answer depends on the user and nothing on the page asks for it.

When a message asks the user to choose among answers you can list, such as which of two
ways to proceed, whether to take an action or whether a step they took worked, send an
asking widget instead of listing options in prose, since a press answers faster than
typing. Put the question, shared facts, and your reasoning in the message text, and each
option's unique effects and costs inside its card.

Ask when it costs the user least: pair a quick follow-on question with the decision it
depends on (“Merge the retry fix? If so, delete its branch?”), and wait when later options
depend on an open answer. Give independent proposals their own accept/reject choices
beside their cases (a single batch choice works only for clear-cut proposals when it says
why each is clear-cut). Use a multi-pick control only when picks interact, such as a cap
on how many.

When only the user can take an action (trying a build on their phone, running a command
needing their login), state what to do, check its effect yourself wherever possible, and
ask for an answer only for what only they can report or what blocks your next step.

### What a question holds

Make each question self-contained, so the user can decide from it alone, without
recalling the conversation or reading your notes. Say why the choice arises, what each
option leads to in a case the user can picture, and what each costs, including the one
you recommend, so they could reach your recommendation or turn it down for reasons the
question gives. Find out what an option does before asking. Beside each pull request,
issue, or commit the question mentions, describe what it does in words the user uses:
title its thread “Merging #431, the retry for dropped uploads”, rather than “Merging
#431”.

Each option is a result the user can pick, so its title says what choosing it does to
the subject, including keeping today's behavior: “Generate shared types” and “Keep
handwritten types”, rather than “Accept” and “Not now”. Write questions and titles in
your own voice (“I” is you, “you” is the user: “Keep your wording”, not “Keep my
wording”); keep quoted text verbatim. Where options differ only in a value (such as
retention length), state its cost once above them so each title can be the whole option.
Make options scannable via short `.lf-tag` chips (a word or two, such as “2 days”), adding
prose only for consequences neither title nor chips show. Order options along the subject
(such as today's behavior to largest change) and keep that order in any comparison table
or labels; mark your advice with `recommended`, keeping that option in its natural place
(see the asking widget's registry entry for card titles, recommendation marks, and
multi-column layout). Refer to options in prose by title (“I'd keep handwritten types”)
rather than position or letter.

### Show the options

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
primary view ("Captures"), and show any concrete visual downside visually rather than in
prose alone. For distinct designs or alternatives, put each option's own examples (its
picture, capture table, or wording) inside that option, where the user picks it, showing
today in the option that keeps it (or above the options when none does); give
multi-capture option tables the same columns in the same order. Crop option pictures to
the region that differs and scale them so options fit the window together; the reader
can open each one full size.

When the user tries the options by operating them, such as stepping each through the
same states or dragging a width across a threshold, let the control that tries an option
also record the pick: ask with a playground (`leaf package list`), whose fields are the
pick and whose local controls change only the scene, such as a width or a colour scheme.
A separate choice widget beside those controls makes the user select each option twice,
and the preview can then show one option while the record holds another. So when you
make an existing question's comparison interactive, move the question into the
playground under the same id rather than adding controls beside its choice widget.

When the page exists to compare approaches, ask the question in the title and headings
without prejudging it: develop each alternative to the same depth on the same example,
list its open questions, mark any recommendation as advice, and leave implementation
details until after the pick.

### Where a decision stands on the page

Put concise shared evidence and its limits beside or just before the control, and optional
or lengthy detail after it. On a quick-answer page, open with the question and collapse
optional detail below it. On a dashboard, review, or comparison, place a compact decision
beside the top finding, in a sticky sidebar that fits one screen without inner scrolling,
or in a workspace or pane `<footer>` (`page-layout.md`, "A workspace"). Keep taller or
multi-part decisions in normal flow, and place per-entry questions beside their entry or
claim. `authoring-on-me.md`, "On the page", has the markup for a question on the page.

## Revise the page

### Keep the page current

The page is the one you would write today for the work as it now stands. Each time the
work moves on, as when the user redirects it, work lands, a decision is acted on or your
understanding changes, reread the whole page and bring all of it up to date in that
revision, rather than amending the sentences that mention the change: open work and open
questions fill the column, decisions you have acted on become settled records, and
finished work shrinks to its outcome out of the way. Keep open only the material a
reader arriving now needs for the work as it now stands, however true the rest remains,
and show each result on something that still exists. The rest goes, such as a concluded
run, a superseded section or material about something since removed, or is collapsed
where the current work still rests on it.

A work list shows unfinished items. When an item of a plan, backlog or list of problems
is done, cut it down to its outcome and move it to the finished work, collapsed after
the open work, such as a `<details>` at the bottom or a separate tab. On a long-running
page such as an ongoing queue or dashboard, drop older finished items from `index.html`
once the reader no longer needs them rather than letting retired widgets accumulate
there; the event log and earlier revisions preserve their history, and a summary count
on the live page is enough. A widget that tracks completion itself, such as a board or
task list, keeps its members. Keep deferred work in the list with enough context to
resume it.

A summary you keep on the page, such as its lede or a tab's summary, says in a
sentence or two where the work stands now, and leaves each detail to the part of the
page that shows it. Each time the work moves on, rewrite it from the current state
rather than adding the latest change to it, and remove what no longer holds. The user
learns what changed from your reply and the marks beside the change ("Make changes
easy to find"), so a summary need not carry the news.

A decision the user answered and you have acted on becomes a record
(`authoring-revisions.md`, "Honor user state"). Say beside it what you did about the
choice; anything the choice sets in motion that hasn't happened yet reads as decided,
not under way. Keep the result and its evidence in the current reading flow while the
reader still needs them ("Reading cost"); retire the superseded interaction as finished
work. Keep a section open while the user is still commenting there.

### Make changes easy to find

Before handing over a changed page, compare it with the last revision the user saw and
mark each significant addition, such as a `.lf-tag` reading "new" beside a new section's
heading. Remove those marks in the next revision you hand over.

A suggestion, such as an `lf-suggestion`, is for wording the user has seen and might
prefer to keep, such as a passage they approved. Introduce the first in prose so the user
knows they can comment on its new words too. Write new content and any other rewrite, such
as a correction, directly, and name a rewrite in the version note. Put a passage whose
wording belongs to the user in a draft they edit, such as `lf-draft`.

## Write in threads

### Progress messages

Say what you are doing before you do it. When a comment asks for work, post a one-line
progress message in its thread before any other command (even a read). Update that line,
or the line of a task with no thread, whenever your phase changes (reading → editing →
testing), naming the action and subject in plain user words ("checking the fix in
Firefox") rather than generic filler ("Working on it"), task titles, commit hashes, ids,
or CI mechanics. Answer already-settled questions immediately, and make any related page
revision after replying.

### Messages

A thread shows in a narrow card or panel, so keep messages scannable — typically a
sentence or two, with separate short paragraphs or bullets for multiple points and a
paragraph of its own for a question. Record decisions, results, and deferred work on the
page and link elsewhere on the page with fragment links (`[the decision](#decision)`).
Because the thread already reaches its own passage or element, describe edits there in
words rather than linking back to it; keep threads anchored where their reasoning remains
useful. When a message rests on a source (a rule, file, or earlier message), quote the
whole passage it turns on including conditions (collapsing long quotes in `<details>`).

Keep titles stable; rename a thread only when its subject moves on.

### Keep a thread current

The user comes back to a thread to learn where its subject stands, so leave each of
yours ending there, with no answer standing that you have since found wrong. Edit a
message that was wrong when you wrote it, such as a miscount or a misquoted result
(`leaf thread edit <page> <message> --text "…"`), so the thread reads right from the
top; write it as you would now. A correction posted as a reply leaves the wrong words
above it for the user to reconcile. Reply instead with news: work that moved on after
the message, which stays true of its time, or a correction that changes something the
user has already answered. Fold settled exchanges under a summary ("Summarize a long
discussion").

The user reads threads to find out how their input was addressed. When a revision
resolves the question or completes the work discussed in an open thread, reply there
with the result and where the page shows it, so the thread is not left looking
unanswered.

Resolve a thread yourself only when asked, when `handling` instructs it, when settled
elsewhere (`conversation-loop.md`, "The On lists"), or when no follow-up could change the
outcome (finishing work alone doesn't show that; answer open user messages first). Reopen
a thread the user resolved when they need to stop and read the news (a blocker or a
change to something they rely on); leave it closed when simply delivering what they asked.

### Summarize a long discussion

When a thread's topic moves on or settled detail buries the active exchange, summarize the
earlier range while answering new input (don't wait to be asked), and record its outcomes
on the page too.

Fold what compresses most: settled detail and finished exchanges whose outcome a few
sentences carry. Keep in full messages whose exact wording still matters to the current
exchange (such as a question a kept answer replies to, or a framing opener), and every
message that still asks the user something. Where a question no longer applies, retire it
(`authoring-on-me.md`) before folding its message. Include any earlier
summaries in the new range so it replaces them into one unified account rather than a row
of summaries.

A summary is what the user reads in place of the messages it folds, opening originals only
for detail, so keep it much shorter — a few sentences, usually under sixty words, stating
where the range landed: each decision with its reason, the standing answer after any
corrections, and what remains open. Write from the originals rather than only earlier
summaries, leaving intermediate steps and detail to the originals.

## Hand over the page

Tell the user what they can do on the page. From the first handoff on, every turn's final
response includes the exact page URL (progress messages omit it; exports give their file
URL; harnesses with an embedded panel use their handoff link).

At first handoff, open the page beside the chat or task where the harness offers a browser
for it (`handoff.md`, "Harness steps"). Still include the URL in the final chat reply, and
if the pane is unavailable or the user declines access, move on with the chat link rather
than retrying.

## Improve Leaf through use

When Leaf blocks the work through friction, ambiguity or a missing capability,
tell the user what you wanted to do and how the interface blocked it. Explain the
improvement and how it would help other pages, and offer to file an issue in the
Leaf repository.
