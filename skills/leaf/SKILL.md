---
name: leaf
description: Builds a live page for the user to inspect, explore and act on the work. Use for findings, options or reviews instead of a chat write-up, for live progress or interactive tools, and for input from a Leaf page.
allowed-tools:
  - Bash(leaf:*)
  - Bash(jq:*)
  - Bash(mktemp:*)
---

Develop the work with the user on a live web page: they read it, comment on any passage
and answer its questions, and you revise it while they watch.

With no subject in `$ARGUMENTS`, continue the work already under discussion. For input
Leaf delivers from an existing page, start at **When the user responds**, using that
page.

$ARGUMENTS

## A good page

Make the best web page you can for this user. Its design is yours, and it follows from
what the user came to see, decide or do. Give that the best space: keep the title and
introduction short, so the first screen holds the finding, the comparison or the choice
itself, in type, colour and tone that belong to its subject. Put side by side what the
user will compare. Where they can change something, such as an assumption or a setting,
let them change it beside what depends on it, and see the effect there.

Let the user check each claim where it stands, with the readings, cases, source lines or
working it rests on beside it, in a `<details>` when they are long. Keep each fact you
were given that bears on the decision, such as a limit or a past incident, beside the
part it bears on. Where the material disagrees with itself, or a figure is your own
estimate, say so there, since a choice you make in silence reads as a fact. Link each
pull request, issue, commit and file where you name it.

Give the user enough to act on, with any caveat that could change their mind, and stop
there. Each further section costs them reading, so fold what few will want, and leave
out what wouldn't change what they do.

## What Leaf gives you

One page can draw on every level:

- **The core** is on every page: comments on any passage, revisions that arrive while the
  user reads, the list of what waits on them, and a record of it all.
- **Bundled packages** add widgets and themes. Choices, editable drafts, charts and
  boards are on every page. `diff` adds patches, `diagram` boxes and arrows,
  `playground` one preview that each choice changes, and `monitoring` readings that
  change. `ui` is a plain theme for tools, dashboards and technical work, and `reading`
  one for prose: recolour either for a subject with a look of its own, or take neither.
  A widget brings what is slow to build well by hand: the user's answer is recorded, a
  chart's points and a patch's lines take comments, and the keyboard works.
- **The user's own packages** show how they want their pages, so one comes before a
  bundled one that does the same job.
- **A widget you write** records an answer or follows live data as a bundled one does,
  and takes time to learn (`references/extending-leaf.md`).
- **HTML, CSS and JavaScript** work as on any web page, and carry the content, the
  arrangement and whatever is particular to this page.

Look first for a widget that does the job. Where none fits the design, your own HTML is
better than a widget bent to it.

## Write a page

```bash
leaf page init --package <package> <page> && leaf page reference <page> && leaf server start <page>
```

`<page>` is a new directory, usually `~/.local/state/leaf/pages/<slug>`, and each
package the page needs takes its own `--package`. Where `leaf` isn't on `PATH`, run
`../../bin/leaf` from the directory that holds this file.

Before you write, give the user the `url` it ends with, written out in the message with
your next command, since they may not see a command's output. The page appears there
when you first save it, and each later save replaces what they are looking at.

The reference is all you need to write the page: the Layouts, colours and elements it
can use, each with an example, and the packages that would add more. To add one, run
`page init` and `page reference` again, naming every package the page should have. `leaf
page reference <page> lf-options lf-chart` prints the finer points of the elements you
name. `user_instructions`, where a command prints any, is what the user asks of every
page: follow it over this file, and load a skill it names.

Write `<page>/index.html` as a complete HTML document, with a `<title>` of about 24
characters, which a browser tab shows whole, and a meta description, which a link's
preview shows. Files it loads go in `<page>/page/`, which the page names as `/page/…`;
put long CSS or script there, so a later edit touches that file alone. Leaf asks two
things for the user's comments and answers:

- Give each section, and each thing the user might comment on or link to, an `id`, and
  keep it through your revisions.
- Ask what only the user can decide, through a widget that records the answer, such as
  `lf-options`, and say what they, or the people they serve, would see happen under each
  choice, in everyday words. What the user does with a button or field of your own stays
  in their browser.

Save the page as soon as it reads well from top to bottom, since the user may be waiting
at its URL. `leaf page check <page>` says what, if anything, keeps it from showing
there. Then look at it as the user will, and try what it asks of them, on a copy that
needs no server and records nothing:

```bash
leaf page export <page> --draft --runtime -o try.html
```

Open its `file://` URL at the user's window size with Playwright, which `"$(leaf
--root)/.venv/bin/python"` has (`channel="chrome"`). The copy submits nothing and an
option in it takes no pick, so set `selected` on one to try a script that follows it.
Fix what you found in one edit, and leave it there: when your turn ends, Leaf draws the
page at widths from a phone's to a desktop's, and wakes you if something fails.

End this turn, and each later one, with the page's URL and what you need from the user.
Ask it on the page first, since they look to its list for what waits on them
(`references/conversation-loop.md`, "The On lists", where no widget asks it). Input on
the page wakes you, so there is nothing to wait for. Where your harness shows pages
beside the chat, as Claude Desktop's Browser pane and Codex's `open_in_codex` do, open
the URL there too. In Claude Code, make the last line `needs input: <what you need>`
while the page asks the user anything and `result: <what you delivered>` once nothing
waits on them or on running work, since the session list sorts by it.

## When the user responds

Answer on the page, since a chat reply doesn't change it. Before your first answer, read
`references/conversation-loop.md` and `references/harnesses.md`, and
`references/threads.md` for a message.

Whenever the user returns, the page should be the one you would write today for the work
as it now stands. Each time the work moves on, reread the whole page and bring all of it
up to date in that revision, rather than amending the sentences that mention the change:
open work and open questions fill it, a decision you have acted on becomes a settled
record, and finished work shrinks to its outcome.

The user's input reaches you only between your steps, and it comes before the work in
hand. While you hold a page, you and any fork answering a thread keep each step you wait
on to about a minute. Run anything longer in the background, and end your turn if your
harness wakes you when it finishes, or check on it a minute at a time. Give substantial
work to a subagent, so that you stay free for the user. A full rewrite of a document
goes to one without this session's history, so that it works from the material rather
than from earlier drafts: give it the reader's question, the material, this file, any
`user_instructions` and a directory of its own.

A preference the user states for every page goes, once they agree, in the `instructions`
string of `~/.config/leaf/config.toml`, which every harness's agents follow, or in the
skill it names. When Leaf itself gets in the way, tell the user what you wanted to do
and what stopped you, and offer to file an issue in the Leaf repository.

## Other work

Read a reference when its subject comes up, unless its text is still in your context.

- `SOUL.md`: what the user can count on from a page, for a call nothing here settles.
- `references/conversation-loop.md`: work that runs past the turn, delegated work, a
  request no widget answers, and what the user has seen.
- `references/authoring-on-me.md`: asking the user something in a thread, or on a page
  they have already seen.
- `references/authoring-revisions.md`: changing a page the user has seen.
- `references/page-checkpoints.md`: a page that has to be especially good or outlast this
  conversation, stamping a version, and ending a page.
- `references/live-samples.md`: a Leaf page the user operates inside a page or a message.
- `references/serving-pages.md`: `--export`, a URL the user can't reach, a page that
  outlives the session, a page from another session, and a page a Leaf update broke.
- `references/page-behavior.md`: a page script that draws asynchronously, takes keys, uses
  shadow DOM or lays out comments itself.
- `references/extending-leaf.md`: writing a widget, a theme or a package.
