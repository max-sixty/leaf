---
name: leaf
description: Builds a live page for the user to inspect, explore and act on the work. Use for findings, options or reviews instead of a chat write-up, for live progress or interactive tools, and for input from a Leaf page.
allowed-tools:
  - Bash(leaf --help)
  - Bash(leaf --root)
  - Bash(leaf --version)
  - Bash(leaf connection --help)
  - Bash(leaf connection bind --help)
  - Bash(leaf connection unbind:*)
  - Bash(leaf data:*)
  - Bash(leaf delivery:*)
  - Bash(leaf file --help)
  - Bash(leaf file bind --help)
  - Bash(leaf file unbind:*)
  - Bash(leaf package --help)
  - Bash(leaf package check:*)
  - Bash(leaf package init --help)
  - Bash(leaf package install --help)
  - Bash(leaf package list:*)
  - Bash(leaf package run --help)
  - Bash(leaf page --help)
  - Bash(leaf page check:*)
  - Bash(leaf page claim:*)
  - Bash(leaf page close:*)
  - Bash(leaf page events:*)
  - Bash(leaf page export --help)
  - Bash(leaf page init:*)
  - Bash(leaf page inspect:*)
  - Bash(leaf page list:*)
  - Bash(leaf page media:*)
  - Bash(leaf page observations:*)
  - Bash(leaf page picture:*)
  - Bash(leaf page reference:*)
  - Bash(leaf page release:*)
  - Bash(leaf page report:*)
  - Bash(leaf page stamp:*)
  - Bash(leaf page state:*)
  - Bash(leaf server --help)
  - Bash(leaf server run:*)
  - Bash(leaf server start:*)
  - Bash(leaf server stop:*)
  - Bash(leaf task:*)
  - Bash(leaf thread:*)
  - Bash(leaf wait:*)
  - Bash(jq:*)
  - Bash(mktemp:*)
  - Read(~/.local/state/leaf/screens/**)
  - Read(/${CLAUDE_SKILL_DIR}/**)
---

Make the user a Leaf page: they comment on any passage, their answers reach you, and
each save shows in their open tab.

$ARGUMENTS

For `--export`, leave `leaf server start` out of step 3, and finish as
`references/serving-pages.md`, "Exported files", says.

## Goals

### A good web page

Make the best web page you can for this user. Its design is yours, and it follows from
what the user came to see, decide or do.

### What Leaf gives you

Leaf is a platform with several levels, and one page can draw on all of them:

- **The core** is on every page: comments on any passage, revisions that arrive while the
  user reads, their On Me list, and a record of it all.
- **Bundled packages** add widgets and themes. Choices, editable drafts, charts and boards
  are on every page, and diffs, diagrams, live readings and playgrounds come with a package
  you select. A widget brings what is slow to build well by hand: the user's answer is
  recorded, a chart's points and a patch's lines take comments, and the keyboard works.
- **The user's own packages** add more of both. One they installed shows how they want their
  pages to look and work, so it comes before a bundled one that does the same job.
- **A widget you write for one page** can record an answer or follow live data as a bundled
  one does. It is a component in Leaf's framework, which takes time to learn. Make it a
  package if later pages would use it.
- **HTML, CSS and JavaScript** work as they do on any web page, and carry the content, the
  arrangement and whatever is particular to this page (`references/page-behavior.md`).

Choose the level for each part by what it gives the user and what it takes to build. Look
first for a widget that does the job. Where none fits the design, your own HTML is better
than a widget bent to it.

### A conversation the user can rely on

Give the user's questions and changes of direction priority, and keep the page current.
[SOUL.md](SOUL.md) says what they can count on; read it before authoring or responding.

The user looks to their On Me list for what needs them, so everything waiting on them is
a question there, whether or not your next step depends on it. A widget that asks puts
itself on the list, and you register anything else before a page heading, a chat open item
or a `needs input:` line mentions it (`references/conversation-loop.md`, "The On lists").

## Make the page

1. **Start the page.**

   ```bash
   leaf page init --package playground <page>
   ```

   Keep `playground` in it whatever else you add: it holds the form that sends you each answer.
   `<page>` is a new directory, usually `~/.local/state/leaf/pages/<slug>`, or `.leaf/<slug>`
   in the project where a sandbox can't write there. It will hold the user's comments, so keep
   it out of `/tmp`, which the system clears, and copy a `.leaf` page out before you remove its
   worktree or run `git clean -x`. Where `leaf` isn't on `PATH`, run `../../bin/leaf` from the
   directory that holds this file. Follow any `user_instructions` it prints as the user's own:
   they come from `instructions` in `~/.config/leaf/config.toml`, where a preference the user
   states for every page goes once they agree.

   Prose-led narratives, essays and editorial reports take Leaf's `reading` theme: put
   `--package reading` first in that command. Any other page has its own look, or a theme the
   user installed or asks for. `leaf package list` names what else you can add, such as patches
   and diagrams whose parts take comments, and `leaf page reference <page>` says how to write
   each element. Read the selected packages' instructions, scan the names, and read the entry
   of each element you use, with any other Leaf element its `example` uses and any contract its
   `inputs` name, from `.["$data"].contracts`:

   ```bash
   leaf page reference <page> | jq -r '.["$instructions"] | to_entries[] | .key as $audience | .value | to_entries[] | "# \(.key) (\($audience))\n\n\(.value)"'
   leaf page reference <page> | jq -r 'keys_unsorted[] | select(startswith("$") | not)'
   leaf page reference <page> | jq -c '.["lf-options"]'
   ```

2. **Make the Leaf page.** Before you write, work out what you have been asked to do once the
   user has read the page. If that waits on their choice or approval, or they may change some
   of what you propose, the page takes it. Otherwise it asks them nothing.

   What would make this page exceptionally useful to the person opening it? Give that the best
   space on the page. Give people the thing they came to judge. Let them try a proposed
   interaction, see a change on a real example, or read the exact words in question. A draft of
   a screen that exists holds everything that screen holds, at its real size. Let them see the
   effect where they act: a headline, a count or a note that states a result follows what they
   change. Let them finish there: a list to work through takes ticks, and a letter or a message
   that follows from their answer is written as they choose, theirs to edit and copy. Keep what
   is only theirs, such as a tick or a filter, in `localStorage`.

   On the first screen, show the answer or state of things, what it rests on, and what you ask
   of the user; background comes after. Check every sum, and mark a figure or an example you
   made up as made up. Let size, weight and space say what matters most, not a coloured edge on
   a box. Without a theme, choose the type, colours and spacing that suit this subject, in the
   page's own CSS. Setting `color-scheme`, `--lf-paper`, `--lf-ink` and `--lf-accent` on
   `:root` to yours carries them to Leaf's controls. Write `<page>/index.html` with its style
   and script inside it, so that one save changes the whole page. A file it loads goes in
   `<page>/page/`. Give each section, table and figure an `id`: a link or a comment lands
   there. Where a tab or a script hides one, use `hidden="until-found"` and show it on
   `beforematch`.

   Take each choice with a plain `<form>` in the page's own design, with room for a condition
   on it, written in the HTML rather than by a script. That includes a choice the page already
   acts on, such as a date that changes the total or a size that changes a command to copy: the
   form holds the control that tries it. One element round the form sends the answer to you and
   keeps it for them, which nothing else on the page does, even where they ask for a page that
   needs no server:

   ```html
   <lf-playground id="store-ask" label="Which retry store should we build?">
     <form>
       … the page's own controls, each with a one-word `name` …
       <button>Record decision</button>
     </form>
   </lf-playground>
   ```

   Once it is sent, the button stays pressed until something changes, and pressed again it
   takes the answer back. A reload fills the fields in again before the page's script runs, so
   the script draws what follows from them, the condition included, as it starts, on each
   `input`, and after a save on the document's `lf-page-interface` event, looking each element
   up anew. Show a record of the decision with a CSS rule on
   `lf-playground[data-lf-playground-chosen]`, which holds only while the fields are as sent.

   Choices that settle one result share a form beside it, such as what to do about a customer
   and the day to write to them, or a gap and a type size; any other question has its own. A
   setting starts on what you propose. A question, with one pick or several ticks, starts
   empty: say in words which answer you suggest. `label` is the question as the user's list, On
   Me, shows it, so it names its subject. Where one press decides, each choice is a button:
   `<button name="action" value="refund">Refund</button>`.

3. **Look at it once.** Run `leaf page check <page>`, fix every failure, and open all the
   pictures it saves (`browser.screens`) in one step. Fix in one save what would stop or
   mislead them, such as an empty chart, a decision out of view or a result you haven't seen
   yourself, and leave the other words and the layout as they are. Then run `leaf server start
   <page>` and give the user the `url` it prints, before you do anything else to the page.
   Where Claude Desktop offers `preview_start` or `browser_repl`, open it beside the chat too.
   Try its script after that in the file opened from disk, where a press only reloads it, since
   Leaf records a press on the served page as the user's.

4. **End your turn** with the page's address and anything you need from the user. Their input
   wakes you, as does an error when Leaf loads the page at other widths. First review and
   stamp, once, a page that outlives this conversation, such as a dashboard or a shared report
   (`references/page-checkpoints.md`, "Review a record").

   In a Claude Code background session, where `$CLAUDE_JOB_DIR` is set, end every turn with a
   line of its own, at most 200 characters, which files the session in the user's list: `needs
   input: <what you want back>` while a question on the page waits for them, and `result: <what
   you delivered>` once none does and no work is running.

## When the user writes back

**Answer a comment before you edit.** What the user does on the page reaches you with its
`handling`, which says how to answer it. As soon as you know something a comment asks about,
say it in its thread: the answer to a question, whether an objection holds, or what a change
they asked for turns up, such as the new count.

**Change the page by saving it.** Edit `<page>/index.html` itself, and save as soon as the edit
is written. A save keeps the user's place and the words and picks they haven't sent, so a
change of words, figures or data needs no check or reading first. Look again, or dig further,
only after the save, and only where that could change what you gave them, as a chart you
rebuilt could. However they ask, change what they asked for and leave everything else where it
was, including the options they could still pick. Where the change has to move something else,
say what you moved. Where they judge the change by eye, such as more air, a bigger title or a
calmer red, save your best guess and put the control for it on the page, so that they settle it
themselves and send you the value. They have the page open, so end the turn with its address
and a line on what it doesn't say.

**Each time the work moves on,** as when the user brings something new or work lands, reread
the page and bring all of it up to date: open work and open questions fill the column, and
finished work shrinks to its outcome, out of the way.

**Once they answer in chat or a comment,** an approval included, first say what they decided,
in your reply and on the page, its opening included, so that it no longer reads as waiting for
them. Write `settled` on the `lf-playground` or `lf-options` that asked: the question leaves
their list.

Read `references/harnesses.md` outside Claude Code before your first turn ends, and before you
hand page work to a subagent; `references/serving-pages.md` when the user wants the page on
their phone or another device, or to send it to someone; and `references/conversation-loop.md`
for work that goes on after your turn.

Where Leaf itself gets in your way, tell the user what you wanted to do, and offer to file an
issue in its repository.
