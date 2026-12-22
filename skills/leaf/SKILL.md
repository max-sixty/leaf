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
---

Make the user a web page, which Leaf serves live: they comment on any passage, their
answers reach you, and each save shows in their open tab.

$ARGUMENTS

For `--export`, leave `leaf server start` out of step 1, and finish as
`references/serving-pages.md`, "Exported files", says.

1. **Give the user the page's address first.**

   ```bash
   leaf page init --package playground <page> && leaf server start <page>
   ```

   `<page>` is a new directory, usually `~/.local/state/leaf/pages/<slug>`, or
   `.leaf/<slug>` in the project where a sandbox can't write there. Where `leaf`
   isn't on `PATH`, run `../../bin/leaf` from the directory that holds this file. Follow any
   `user_instructions` it prints as the user's own: they come from `instructions` in
   `~/.config/leaf/config.toml`, where a preference the user states for every page goes once
   they agree. Give the user the `url`, and say that the page will appear there.

2. **Make the page as you would for a browser, with nothing else in mind.** Before you write,
   work out what you have been asked to do once the user has read the page. If that waits on
   their choice or approval, or they may change some of what you propose, the page takes it.
   Otherwise it asks them nothing. On the first screen, show the answer or state of things, what
   it rests on, and what you ask of the user; background comes after. Let size, weight and
   space say what matters most, not a coloured edge on a box. Write `<page>/index.html` with
   its `<head>` and `<body>` tags, and its style and script inside it, so that one save
   changes the whole page. A file it loads goes in `<page>/page/`. Give each section, table
   and figure an `id`: a link or a comment lands there. Where a tab or a script hides one,
   use `hidden="until-found"` and show it on `beforematch`.

   Take each choice with a plain `<form>` in the page's own design, with room for a condition on
   it, written in the HTML rather than by a script. One element round it sends it to you, and no
   button outside it does:

   ```html
   <lf-playground id="store-ask" label="Which retry store should we build?">
     <form>
       … the page's own controls, each with a one-word `name` …
       <button>Record decision</button>
     </form>
   </lf-playground>
   ```

   Once it is sent, Leaf says so in the button's place, with Undo; where each choice is a
   button, it says so under the form, so leave a clear line there. After a reload it fills
   the fields in again before the page's script runs, and a save doesn't run an unchanged
   script again. So the script draws what follows from the fields, the condition included,
   as it starts, on each `input`, and on the document's `lf-page-interface` event, looking
   each element up anew. The page needs no `submit` handler, saved copy or “sent” of its own.

   A question the user can answer by itself has a form of its own. Settings that start on what
   you propose share one form, with one button to accept them all. Say in words which answer you
   suggest, and mark only the one the user has picked. `label` is the question as the user's
   list, On Me, shows it, so it names its subject. Where one press decides, each choice is a
   button: `<button name="action" value="refund">Refund</button>`. The element's
   `data-lf-playground-chosen` then holds what was sent, as JSON, for the page to draw.

   Save `index.html` once the page says what it has to say: the user starts reading then.

3. **Look at it** at the user's window size, and try its controls, in the file opened from
   disk, since Leaf records a press on the served page as the user's. Fix what is broken or
   untrue in one save, and leave the other words and the layout as they are.

4. **End your turn** with the page's address and anything you need from the user. Their
   input wakes you, and so does anything that fails as Leaf then loads the page itself.

## When the user writes back

Input from the page comes with its `handling`, which says how to answer it. Your answer is
then on the page, so end the turn in chat with a line.

**Change the page by saving it.** Edit `<page>/index.html` itself. A save keeps the user's
place and the words and picks they haven't sent, so a change of words, figures or data needs
no copy, check or reading first. Look at the page again where it could upset the layout.
However they ask, change what they asked for and leave everything else where it was,
including the options they could still pick. Where the change has to move something else,
say what you moved.

**Once they answer in chat, a comment or a form's note,** an approval included, first say
what they decided, in your reply and on the page, its opening included, so that it no longer
reads as waiting for them. Write `settled` on the widget that asked, such as its
`lf-playground`: the question leaves their list, and its button still sends you a change.
Take the form out only where no choice is left.

Read `references/harnesses.md` outside Claude Code before your first turn ends, and before
you hand page work to a subagent; `references/serving-pages.md` when the user wants the page
on another device, such as their phone, or wants to send it to someone; and
`references/conversation-loop.md` for work that goes on after your turn.

Where Leaf itself gets in your way, tell the user what you wanted to do, and offer to file an
issue in its repository.
