# Threads

An update from the user arrives as a delivery. Its `handling` says how to answer, and
its `answer.ref` is what `leaf thread reply` takes. Each command's `--help` gives its
flags. This file covers the rest: opening a thread, writing a message, and what to do
with a thread as its subject moves on.

## Open a thread

Open a thread to ask the user something or to tell them something about one place on the
page. `--question` keeps it on their Questions list until they answer. Anchor it to a quoted
passage, an element id or something a widget draws, or to nothing for a comment on the
whole page:

```bash
leaf thread create <page> --quote "<passage in the current page>" --title "…" --question --text "…?"
leaf thread create <page> --element <widget-id> --part <part-id> --title "…" --text "…"
```

Quote exact words that occur once in the active revision. `--part` takes what a user can
point at in a widget: a part of a picture, or an item of the data it draws, such as a
row or a diff's line. `leaf page state <page> <widget-id>` lists up to 200 ids under
`widget.parts`; for an item it leaves out, quote its words with `--element`. To name a
thread in a later command, give the id of any message in it.

Threads lists each thread by its title: the question it asks, or a few words naming its
subject. Give one with `--title` when you open a thread with `leaf thread create`. When the user opens a
thread, Leaf titles it automatically (falling back to the opening words or quote when
needed).

```bash
leaf thread create <page> --element <element-id> --title "Afternoon workshop" --text "…"
```

To link to a thread from the page or from a message, use `#thread=<message-id>`, which
opens it where the user is. Elsewhere, add `thread=<message-id>` to the page's URL and
keep the parameters it has.

## Write a message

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
document declarations or `<style>`/`<link rel=stylesheet>`) and draws data widgets
(charts, diagrams) once before posting, refusing draw failures (without a browser,
failures arrive as `error` events when opened). A message leaves out scripts, handlers
such as `onclick`, styles (`style` and an SVG's `<style>`), frames, and an SVG's `<use>`
and `<foreignObject>`, and says nothing of it. Use `<lf-sample>` for live practice pages and their scripts (`live-samples.md`):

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
the words it turns on from the source itself, conditions included.

A formula goes in a `math` fence, or within a sentence in a code span between dollars, as in
``$`x^2`$``.
An image is a Markdown image of the path `leaf page media <page> <file>` prints.

### Ask for a pick

When a message asks the user to choose among answers you can list, such as which of two
ways to proceed, whether to take an action or whether a step they took worked, send an
asking widget such as `<lf-options id="…">` with `<lf-option id="…">` children instead
of listing options in prose. A press answers faster than typing, and the choice waits in
Questions by itself. Put the question, shared facts, and your reasoning in the message
text, and each option's unique effects and costs inside its card (no `<lf-group>` or
heading needed). Title options by what choosing them does, mark your advice with
`lf-recommended` (`authoring-questions.md`, "What a question holds"), and write in your own
voice (“I” = you, “you” = user: “Hold it until you've read it”):

```bash
leaf thread reply <answer.ref> --question <<'EOF'
Which store should own sessions?

I'd keep the account store, which already expires them.

<lf-options id="session-store">
<lf-option id="session-store-account" label="Keep the account store"><strong class="lf-recommended">Keep the account store</strong></lf-option>
<lf-option id="session-store-own" label="Give sessions their own store"><strong>Give sessions their own store</strong> One more service to run.</lf-option>
</lf-options>
EOF
```

Other asking widgets work the same way. Ask on the page
instead, and link the question from the message, when the page should record the
decision or its evidence needs the column's width (`authoring-questions.md`).

## Preserve revised anchors

When a revision rewrites or cuts words a thread quotes, move the thread in the reply
that reports the change, onto the words that replaced them or that now carry its point:

```bash
leaf thread reply <answer.ref> --done --element <element-id> --quote "<new passage>" --text "Updated this and moved the thread to the result."
```

`leaf page check` and your answers name each thread whose words a change to the page, or
to a file it draws, may have dropped. One you have already answered needs no message
only to place it: it stands on the element that held the words until you next have
something to say there. Where nothing on the page carries its subject any more,
`--detach` leaves the thread open in the panel. Resolving it to clear a broken anchor
would hide it from the user, and it keeps the old anchor if they reopen it.

## Keeping a thread current

The user comes back to a thread to learn where its subject stands, so leave each of yours
ending there, with no answer standing that you have since found wrong. Edit a message
that was wrong when you wrote it, such as a miscount or a misquoted result, so the thread
reads right from the top. Write it as you would now; Leaf labels it `edited`, marks it
unread and keeps the old wording in the log. A correction posted as a reply leaves the
wrong words above it for the user to reconcile. Where a message still asks the user to
pick, edit it whenever its facts or your advice change, so they choose from what holds
now. Reply instead with other news: work that moved on after the message, which stays true
of its time, or a correction that changes something the user has already answered. Fold
settled exchanges under a summary ("Summarize a long discussion").

```bash
leaf thread edit <page> <message> --text "The rollout reached 11 hosts."
```

An edit can change a message's HTML too: the user's answers stay on the widget ids it
keeps.

Closing a thread is the user's to do, so leave it open once you have answered. Finishing
the work doesn't show that they have nothing to add. Once every message of theirs in a
thread is answered, you may resolve it where they asked you to, its `handling` says to,
it was settled elsewhere (`conversation-loop.md`, "Questions and Tasks"), or no follow-up could
change the outcome:

```bash
leaf thread reply <answer.ref> --done --resolve --text "Applied."
leaf thread resolve <page> <message>
```

A reply to a resolved thread reopens it. Where the user resolved the thread and your
answer needs no follow-up, add `--resolve` on a `--done` reply to leave it closed, or
settle quietly with `--no-reply`. Resolving ended any questions in the thread and a reply
does not bring them back, so ask again any that still stands.

## What the user has read

`leaf page state` lists under each thread's `unread` your messages the user hasn't read
as they now stand. A message becomes read when the whole of it, or of its summary, has
been on their screen, when they mark it read, or when they act later in the thread.
Unread needs no nudge, and read is not an answer.

## Summarize a long discussion

When a thread's topic moves on or settled detail buries the active exchange, summarize
the earlier messages while you answer new input, without being asked. Read them with
`leaf page state <page> <message>`, and choose a range that runs without a gap, such as
the one a delivery's `summary_hint` suggests.

Fold what compresses most: settled detail and finished exchanges whose outcome a few
sentences carry. Keep in full messages whose exact wording still matters to the current
exchange (such as a question a kept answer replies to, or a framing opener), and every
message that still asks the user something. Where a question no longer applies, retire it
(`authoring-questions.md`) before folding its message. A new summary replaces
each summary it overlaps in full. Messages left out of the replacement appear in
full again. Separate summaries stay folded.

A summary is what the user reads in place of the messages it folds, opening originals only
for detail, so keep it much shorter — a few sentences, usually under sixty words, stating
where the range landed: each decision with its reason, the standing answer after any
corrections, and what remains open. Write from the originals rather than only earlier
summaries, leaving intermediate steps and detail to the originals.

Record the outcomes on the page too, then run:

```bash
leaf thread summarize <page> --from <first-message-id> --through <last-message-id> --file summary.md
```

A summary stays as you wrote it when a message under it is edited or withdrawn, so
summarize the range again when that changes what it reports. A recap in an ordinary
reply folds nothing.
