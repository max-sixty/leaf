# Threads

Incoming user updates carry `handling` clauses with their reply rules and `answer.ref`.
Run `leaf thread --help` for flags. This file covers opening threads, formatting messages,
keeping threads current, and summarizing long discussions.

## Open a thread

Open a thread to ask about or comment on one place on the page, or the whole page with no
anchor. Pass `--question` to keep it in Questions until the user answers:

```bash
leaf thread create <page> --quote "<unique passage in active revision>" --title "…" --question --text "…?"
leaf thread create <page> --element <widget-id> --part <part-id> --title "…" --text "…"
```

Quote exact words that occur once in the active revision. `--part` addresses a visual part
or widget item such as a row or diff line. `leaf page state <page> <widget-id>` lists up
to 200 ids under `widget.parts`; for an unlisted item, quote its words with `--element`.
Any message id in a thread identifies that thread in later commands.

Give every thread you open a short `--title`—the question it asks or a few words naming
its subject—because Threads lists conversations by title. Leaf auto-titles user-opened
threads.

```bash
leaf thread create <page> --element <element-id> --title "Afternoon workshop" --text "…"
```

Link to a thread from the page or a message with `#thread=<message-id>`, or elsewhere add
`thread=<message-id>` to the page's URL, keeping its existing parameters.

## Write a message

Messages are Markdown with inline HTML such as `<details>`, native tables, or asking
widgets. Follow CommonMark HTML-block rules: start a block after a blank line with its
opening tag alone on its line, avoid blank lines inside it, and use HTML tags like
`<code>` instead of backticks inside HTML blocks. Put text with blank lines in a Markdown
fence or a `<pre>` starting on its own line. Inline HTML stays in its paragraph with
Markdown active; escape literal `<` as `&lt;` or in backticks. Use fresh element `id`s not
used in any revision or earlier message. Leaf validates message HTML, refuses document
shells, `<style>`, and `<link rel=stylesheet>`, strips scripts, inline handlers, inline
`style`, iframes, and SVG `<use>`/`<foreignObject>` without saying so, and pre-renders
data widgets before posting (without a browser, draw failures arrive as `error` events
when opened). Use `<lf-sample>` for live interactive demos (`live-samples.md`).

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

Threads render in a narrow card or panel, so keep messages scannable—usually a sentence or
two, with separate short paragraphs or bullets for multiple points and any question on its
own paragraph. Record durable decisions, results, and deferred work on the page, and link
elsewhere on the page with fragment links such as `[the decision](#decision)` or
`[the retry](#client:12-18)` for addressed widget lines or parts, which preview on hover
and reveal hidden views or disclosures. Describe edits to the thread's own passage in
words rather than linking back to it. Whenever an answer rests on a source such as a rule,
file, or earlier message, quote the deciding words verbatim, conditions included.

Write math formulas in a `math` fence or inline as ``$`x^2`$``. Attach local images as
Markdown images of the path `leaf page media <page> <file>` prints.

### Ask for a pick

When a message asks the user to choose among listable answers—such as how to proceed,
whether to act, or whether a step worked—embed an asking widget such as `<lf-options
id="…">` with `<lf-option id="…">` children instead of listing choices in prose. A press
answers faster than typing and registers in Questions by itself. Put the question, shared
facts, and your reasoning in the message text, and each option's unique effects and costs
inside its card, with no `<lf-group>` or heading needed. Title options by what choosing
them does, mark your advice with `lf-recommended` (`authoring-questions.md`, "What a
question holds"), and write in your own voice (“I” is you, “you” is the user):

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

Ask on the page instead, and link to it when the thread sits elsewhere, when a page widget
already owns that decision, when the page should record it, or when its evidence needs the
column's width (`authoring-questions.md`).

## Preserve revised anchors

When a revision takes a thread off the words it quotes, place it in the reply that reports
the change, on the words that replaced them or that now carry its point:

```bash
leaf thread reply <answer.ref> --done --element <element-id> --quote "<new passage>" --text "Updated this and moved the thread to the result."
```

`leaf page check` and your answers name each thread whose words a change to the page, or
to a file it draws, may have dropped. One that stayed on its table cell, as where a
figure changed, needs moving only if that isn't what it is about now. Where nothing on
the page carries its subject any more, `--detach` leaves the thread open in the panel.
Resolving it to clear a broken anchor would hide it from the user, and it keeps the old
anchor if they reopen it.

## Keeping a thread current

Keep every thread accurate from top to bottom so returning readers see where its subject
stands—leave each of yours ending there, with no answer standing that you have since
found wrong. When you ask something new in one, retitle it too (`leaf thread edit <page>
<message> --title "…"`), since lists show the new question under the thread's title.
Edit a message in place (`leaf thread edit`) when it was wrong when written, such as a
miscount or misquoted result, or when facts or your advice change on a message that
still asks the user to pick. Leaf labels it `edited` and marks it unread while keeping
history in the log. Reply instead for genuine progress after a message that was true at
the time, or for a correction that changes something the user has already answered. Fold
settled exchanges under a summary ("Summarize a long discussion").

```bash
leaf thread edit <page> <message> --quote "12 hosts" --text "11 hosts"
```

`--quote` names the words to replace, exactly as the message's source has them, markup
included; without it, `--text` replaces the whole message. User answers stay on the widget
`id`s an edit keeps.

Closing a thread belongs to the user, because finishing work does not mean they have
nothing to add. Once every user message is answered, resolve a thread yourself only if
they asked you to, its `handling` clause says to, it was settled elsewhere
(`conversation-loop.md`, "Questions and Tasks"), or no follow-up could change the outcome:

```bash
leaf thread reply <answer.ref> --done --resolve --text "Applied."
leaf thread resolve <page> <message>
```

Any reply to a resolved thread reopens it. If the user resolved a thread and your answer
needs no follow-up, pass `--resolve` on a `--done` reply, or settle quietly with
`--no-reply`. Resolving clears open questions in the thread and replying does not restore
them, so re-ask any that still stand.

## What the user has read

In `leaf page state`, each thread's `unread` lists agent messages the user has not seen in
full as they now stand. A message becomes read when fully viewed, marked read manually, or
followed by a user action in the thread. Unread messages need no nudge, and reading is not
an answer.

## Summarize a long discussion

When a thread's topic moves on or settled detail buries the active exchange, fold earlier
messages while answering new input, without being asked. Read the thread with
`leaf page state <page> <message>` and pick a contiguous range such as the delivery's
`summary_hint`.

Fold settled detail and finished exchanges whose outcome fits in a few sentences. Keep in
full any message whose exact wording the current exchange still turns on, such as a
framing opener or a question a kept reply answers, and every message that still asks the
user something; retire moot questions first (`authoring-questions.md`). A new summary
replaces any summary it overlaps, omitted messages reappear in full, and separate
summaries stay folded.

A summary replaces the folded messages for readers who only unfold originals for detail.
Keep it concise—a few sentences, usually under 60 words—and write directly from the
originals: state each decision with its reason, the standing answer after corrections, and
what stays open, leaving intermediate back-and-forth to the originals.

Record outcomes on the page too, then run:

```bash
leaf thread summarize <page> --from <first-message-id> --through <last-message-id> < summary.md
```

Summaries stay as written when an underlying message is edited or withdrawn, so
re-summarize the range if that changes what it reports. An ordinary recap reply folds
nothing.
