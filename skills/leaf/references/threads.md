# Threads

Open a thread when the answer depends on the user. Add `--question` to put the message
on their On Me list until they answer (or offer a choice widget when answers are listable,
per "Ask for a pick"). Anchor it to a quoted passage, an element id, a visual part, or the
page as a whole, a page comment:

```bash
leaf thread create <page> --quote "<passage in the current page>" --title "…" --question --text "…?"
leaf thread create <page> --element <element-id> --title "…" --text "…"
leaf thread create <page> --element <visual-id> --part <part-id> --title "…" --text "…"
leaf thread create <page> --title "…" --question --text "…?"
```

A visual is a widget whose `leaf page reference <page>` entry declares `visual`. When
that entry lists prefixes, `leaf page state <page> <visual-id>` returns drawn part ids
and labels under `widget.parts` on demand (drawing once and caching them when no render
pass has read the current revision and data yet), and whole-page `leaf page state <page>`
includes cached `parts` under `elements.<id>.parts` without launching a browser. Both
`leaf thread create --part` and `leaf thread reply --part` also draw on demand when
needed. Parts drawn only on demand (such as a chart data point or closed view) are named
per the widget's guidance.

`leaf thread create` anchors in the active revision as the user sees it: quote exact
unique words within one widget part (including script- or data-drawn words inside
`--element`). Unplaced or duplicate quotes fall back to `--element` or a page comment
(reported in the command's note), and missing or retired `--element` ids are
refused. The opening comment's `id` is the thread id; `leaf page state <page> <message>`,
`reply`, `edit`, `resolve`, and `reopen` accept any message id in the thread.

Link directly to a thread by adding `thread=<message-id>` to the page URL (preserving any
existing query parameters; a reply id lands on that reply, and adding `#element-id` lands
on the element with the thread open without scrolling away; startup input cancels
auto-open). Copy link and the open address bar use the same `thread=` parameter. When the
user comments on repeated text that surrounding context cannot disambiguate, the comment
carries `anchor.detached: true` and keeps its quote in Threads.

Threads lists each thread by its title, a few words naming its subject. Give one
with `--title` when you open a thread with `leaf thread create`. When the user opens a
thread, Leaf titles it automatically (falling back to the opening words or quote when
needed).

```bash
leaf thread create <page> --element <element-id> --title "Afternoon workshop" --text "…"
```

Keep titles stable; rename only when the subject moves on via
`leaf thread edit <page> <message> --title "<a few words>"` (adds no message).

A message is Markdown, and HTML in it draws where you write it, as on GitHub: a formula
inside a sentence, a native table, a bounded log, or a choice ("Ask for a pick" below).
Native HTML needs no widget wrapper and follows CommonMark: start an HTML block after a
blank line with its opening tag alone on its line; Markdown skips block internals (so use
`<code>` rather than backticks inside `<summary>` or option cards), and the next blank
line ends the block (so avoid blank lines inside `<details>` or widgets). Put text with
blank lines in a Markdown fence or a `<pre>` starting on its own line after a blank line
(surrounded by blank lines inside a widget). Inline HTML stays in its paragraph with
Markdown active inside it; write literal `<` in backticks or as `&lt;`. Use fresh element
ids not used in any revision or earlier message. Leaf validates message HTML (refusing
document declarations, `<style>`/`<link rel=stylesheet>`, and markup an HTML sanitizer
always removes) and draws data widgets (charts, diagrams) once before posting, refusing
draw failures (without a browser, failures arrive as `error` events when opened). Use
`<lf-sample>` for live practice pages (`live-samples.md`):

```bash
leaf thread reply <answer.ref> --done <<'EOF'
The deploy passed.

<details>
<summary>Log of <code>make deploy</code></summary>
<pre>Ready
Done</pre>
</details>
EOF
```

A thread shows in a narrow card or panel, so keep messages scannable — typically a
sentence or two, with separate short paragraphs or bullets for multiple points and a
paragraph of its own for a question. Record decisions, results, and deferred work on the
page and link elsewhere on the page with fragment links (`[the decision](#decision)`, or
`[the retry](#client:12-18)` for a widget's addressed line or part), which preview on hover
and reveal closed disclosures, views, popovers, or on-demand widget parts. Because the thread already reaches its own passage or element, describe edits
there in words rather than linking back to it; keep threads anchored where their reasoning
remains useful. When a message rests on a source (a rule, file, or earlier message), quote
the whole passage it turns on including conditions (collapsing long quotes in `<details>`).

Link each pull request, issue, commit, URL, and file or source line with a known
destination where a message names it, since the user reaches each message on its own and
opens what it names from there to check it.

Use `--text` for one-liners and `--file` or stdin heredoc for longer text. Use a `math`
fence for display formulas and `<code class="language-math">` inline (escaping Markdown
syntax like `\\{` and `\*`). Attach images via
`leaf page media <page> <file>` and a Markdown image of the printed path.

`leaf thread reply` takes either a delivered `answer.ref` or `<page> <message>`:

```bash
leaf thread reply <answer.ref> --done --text "The deploy passed."
leaf thread reply <page> <message> --text "The monitoring window has ended."
```

Use the full `answer.ref` to answer a delivered update or post progress on it (settling
every waiting input in the thread up to that ref; Leaf refuses stale refs if the user
replied or undid since, and delivers the change). Multiple replies at the newest ref are
allowed (use `--task` if work remains). Posting by `<page> <message>` answers no
update. `leaf page state` shows the current usable `ref` on each owed `answer`.

Successful answers check and activate saved `index.html` (with the first reply on a
revision reporting `page check` advice); progress and failure reports stay on the active
revision. Rerunning an identical `ref`, text, and flags is a no-op. Forward `answer.ref`
to a command hub worker per its coordinator instructions.

## Preserve revised anchors

When a revision rewrites or cuts a thread's words, move the thread onto the replacement
(or the words carrying its point) in the reply reporting the change, using `--element`
narrowed by `--quote` or `--part` (the thread head keeps the original quote marked as
changed):

```bash
leaf thread reply <answer.ref> --done --element <element-id> --quote "<new passage>" --text "Updated this and moved the thread to the result."
```

Check every open thread a revision or an edit to a bound file affects, not only ones you
answer this turn. `leaf page check` and your answers name the threads whose words a change
may have dropped, with the flags that place them. Detached threads stay open in Threads
and can later move to a real replacement (open a new thread for a different subject).
Don't resolve a thread to clear a broken anchor: resolved threads keep their old anchor if
reopened.

Every answer declares whose turn it leaves:

- `--question`: the user's (a decision, something to try/review, or an answer/permission),
  putting the reply on On Me. Include a choice widget when answers are listable ("Ask for a
  pick" below) so the widget owns the On Me ask; plain text puts `message:<id>` on On Me
  until they reply, react, or resolve. Repeat `--question <id>` for each prior question
  their reply left standing (since any reply clears On Me); ask new questions with bare
  `--question`.
- `--task "<what you owe>"`: yours beyond this turn, opening a task under the reply's id
  until `leaf task status <page> <reply-id> done` ([Long-running work](conversation-loop.md#long-running-work)).
  Starts `waiting` (with a reminder if unstarted or stalled at turn end); add `--running "<line>"` to
  start it immediately, `--later` for deferred work, `--on-hold "<what>"` when blocked
  externally (listed under `on_hold` on future deliveries per
  [conversation loop](conversation-loop.md#delivered-event-batches)), or
  `--gates widget:<id>` when a decision waits on it. Move existing tasks between states via
  `leaf task status`.
- `--done`: nobody's; delivers what was asked and leaves no user decision.
- `--no-reply`: nobody's, quietly (no text, bubble, unread mark, or reopen), for pure
  acknowledgements such as 👍 or `"thanks!"`.

Add `--resolve` alongside `--done`, `--no-reply`, or `<page> <message>` to close the
thread atomically in the same command (refused with `--question`, `--task`,
`--ephemeral`, or an asking widget).

```bash
leaf thread reply <answer.ref> --question --text "How long must exports be kept?"
leaf thread reply <answer.ref> --task "Rebuild the banner quieter" --running "Drafting the quieter banner layout" --text "Rebuilding it; it lands in v4."
leaf thread reply <answer.ref> --task "Redo the card's top line" --on-hold "Whose Words" --text "Held until Whose Words lands, since the top line depends on it."
leaf thread reply <answer.ref> --no-reply
leaf thread reply <answer.ref> --done --resolve --text "Applied; closing this thread."
```

The reply header displays **Waiting on me**, **Still to do**, **Later**, or
**Waiting on <what>**; `--done` reads as finished. A single-emoji reply (`--emoji 👍` with
`--done` or `--task`) works when an emoji is the whole answer; `--question`,
`--ephemeral`, and anchor moves require words.

### Ask for a pick

When a message asks the user to choose among answers you can list, such as which of two
ways to proceed, whether to take an action or whether a step they took worked, send an
asking widget such as `<lf-options id="…">` with `<lf-option id="…">` children instead of
listing options in prose. A press answers faster than typing and waits on On Me by itself.
Put the question, shared facts, and your reasoning in the message text, and each option's unique
effects and costs inside its card (no `<lf-group>` or heading needed). Title options by
what choosing them does, mark your advice with `recommended`, and write in your own voice
(“I” = you, “you” = user: “Hold it until you've read it”):

```bash
leaf thread reply <answer.ref> --question <<'EOF'
Should signing out on one device sign you out everywhere?

I'd keep the others signed in, so that you can carry on working there.

<lf-options id="sign-out">
<lf-option id="sign-out-here" label="Sign out on this device" recommended><strong>Sign out on this device</strong> Whoever has a phone you lost stays signed in on it.</lf-option>
<lf-option id="sign-out-all" label="Sign out everywhere"><strong>Sign out everywhere</strong> You sign in again on each device you use.</lf-option>
</lf-options>
EOF
```

If the user replies in words instead, the delivery lists the open widget in `waiting`;
resolve the thread once answered (`conversation-loop.md`, "The On lists"). Other asking
widgets (such as `<lf-draft required>`) work identically. Put decisions the page records,
or ones needing column-width evidence, on the page (`authoring-on-me.md`) and link them.

### Progress messages

Use `--ephemeral` for one-line progress while work runs (starts the task it addresses,
the update's or your own open one, updates Leaf's panel status per
[conversation loop, "When to write"](conversation-loop.md#when-to-write), and does not
answer the update; use `<page> <message> --ephemeral` when no reply is owed):

```bash
leaf thread reply <answer.ref> --ephemeral --text "Checking the keyboard route."
```

Progress displays as one dim working message (not unread), replaced by your next message
(unless the user wrote after it) and cleared once its linked start or session generation
ends if nothing before it owes an answer. Progress carries text only — questions, tasks,
HTML, anchor moves, and failure answers require ordinary replies. Asking widgets keep
their thread at "Your turn" until answered; opening a thread waits on the user only with
`--question` or an asking widget.

## Keeping a thread current

The user comes back to a thread to learn where its subject stands, so leave each of yours
ending there, with no answer standing that you have since found wrong. Edit a message
that was wrong when you wrote it, such as a miscount or a misquoted result, so the thread
reads right from the top. Write it as you would now; Leaf labels it `edited`, marks it
unread and keeps the old wording in the log. A correction posted as a reply leaves the
wrong words above it for the user to reconcile. Reply instead with news: work that moved
on after the message, which stays true of its time, or a correction that changes something
the user has already answered. Fold settled exchanges under a summary ("Summarize a long
discussion").

```bash
leaf thread edit <page> <message> --text "The rollout reached 11 hosts."
```

Edits may update message HTML too (user answers stay attached to kept widget ids; later
user replies stay as written, and edits answer none of the user's updates).

Ordinary replies leave threads open (or reopen agent-resolved ones) so the user can review
and resolve them. Resolve a thread yourself only when asked, when `handling` instructs it,
when settled elsewhere (`conversation-loop.md`, "The On lists"), or when no follow-up
could change the outcome (finishing work alone doesn't show that; answer open user
messages first):

```bash
leaf thread reply <answer.ref> --done --resolve --text "Applied."
leaf thread resolve <page> <message>
```

A user-resolved thread is closed: resolving clears their list without withdrawing what
they asked, so your reply goes in closed (noted by `leaf thread reply`). Call
`leaf thread reopen <page> <message>` before or after replying when the user needs to stop
and read the news (a blocker or a change to something they rely on); leave it closed when
simply delivering what they asked (asking them a question reopens automatically).
Reopening puts back on On Me the questions your own resolve ended, not those the user's
ended; a reply that reopens a thread puts none back.

## What the user has read

Each thread in `leaf page state` lists under `unread` agent messages the user has not read
in their current wording. A message counts as read once displayed whole (or folded under a
displayed summary), marked read, or followed by user activity in that thread;
`leaf thread edit` marks it unread again. Unread status doesn't change turns (unread needs
no nudge; read is not an answer).

## Summarize a long discussion

When a thread's topic moves on or settled detail buries the active exchange, summarize the
earlier range while answering new input (don't wait to be asked). Read the originals via
`leaf page state <page> <message>` (checking any `summary_hint`) and choose a contiguous
range.

Fold what compresses most: settled detail and finished exchanges whose outcome a few
sentences carry. Keep in full messages whose exact wording still matters to the current
exchange (such as a question a kept answer replies to, or a framing opener), and every
message that still asks the user something. Where a question no longer applies, retire it
(`authoring-on-me.md`) before folding its message. A new summary replaces
each summary it overlaps in full. Messages left out of the replacement appear in
full again. Separate summaries stay folded.

A summary is what the user reads in place of the messages it folds, opening originals only
for detail, so keep it much shorter — a few sentences, usually under sixty words, stating
where the range landed: each decision with its reason, the standing answer after any
corrections, and what remains open. Write from the originals rather than only earlier
summaries, leaving intermediate steps and detail to the originals.

Record outcomes on the page too, then run:

```bash
leaf thread summarize <page> --from <first-message-id> --through <last-message-id> --file summary.md
leaf thread summarize <page> --from <first-message-id> --through <last-message-id> --text ''
```

The second form folds without summary prose; both accept `--label <name>` (shown bold
ahead of the summary). Summaries replace the range in the thread (originals stay
unfoldable) and answer no update; a recap in a normal reply folds nothing. Because
summaries stay as written when a folded message is edited or withdrawn, re-summarize the
range whenever a change alters what the summary reports (`summaries` in deliveries and
`thread edit` notes name covering summaries).
