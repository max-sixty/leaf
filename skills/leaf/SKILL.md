---
name: leaf
description: Builds a live page for the user to inspect, explore and act on the work. Use for findings, options or reviews instead of a chat write-up, for live progress or interactive tools, and for input from a Leaf page.
allowed-tools:
  - Bash(leaf --help)
  - Bash(leaf --root)
  - Bash(leaf --version)
  - Bash(leaf connection unbind:*)
  - Bash(leaf data:*)
  - Bash(leaf delivery:*)
  - Bash(leaf file unbind:*)
  - Bash(leaf package --help)
  - Bash(leaf package check:*)
  - Bash(leaf package list:*)
  - Bash(leaf page --help)
  - Bash(leaf page check:*)
  - Bash(leaf page claim:*)
  - Bash(leaf page close:*)
  - Bash(leaf page events:*)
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
   `user_instructions` it prints as the user's own. Give the user the `url`, and say that the
   page will appear there.

2. **Make the page as you would for a browser, with nothing else in mind.** Before you
   write, work out what the user will do next because of the page. If they will choose
   between things you can name, or approve one, the page takes their choice, even where you
   recommend it, and shows them their whole answer in one place: each choice, its note, and
   what happens next. A page they will only read or work from asks them nothing. Write
   `<page>/index.html` with its style and script inside it, so that one save changes the
   whole page. A file it loads goes in `<page>/page/`. Give each section, table and figure an
   `id`: a link or a comment lands there. Where a tab or a script hides one, use
   `hidden="until-found"` and show it on `beforematch`.

   Take the user's choice with a plain `<form>` in the page's own design, written in the
   HTML rather than by a script. One element round it sends it to you, and no button outside
   it does. This is a whole page, and Leaf shows none without its `<head>` and `<body>` tags:

   ```html
   <!doctype html>
   <html lang="en">
     <head>
       <title>Webhook retry store</title>
     </head>
     <body>
       <h1>Where should failed webhooks wait?</h1>
       <lf-playground id="store-ask" label="Which retry store should we build?">
         <form>
           … the page's own controls, each with a one-word `name` …
           <button>Record decision</button>
         </form>
       </lf-playground>
       <script>
         const draw = () => { … what follows from the fields, such as a total … };
         draw();
         document.body.addEventListener("input", draw);
         document.addEventListener("lf-page-interface", draw);
       </script>
     </body>
   </html>
   ```

   Leave a clear line under the button, where Leaf says whether you have the answer and
   offers Undo. After a reload Leaf fills the fields in again, so the page needs no `submit`
   handler, saved copy or “sent” of its own. `lf-page-interface` comes once Leaf has drawn
   the page and after each of your saves, which don't run an unchanged script again, so
   `draw` looks each element up anew.

   A question the user can answer by itself has a form of its own. Settings that start on
   what you propose share one form, with one button to accept them all. `label` is the
   question as the user's list, On Me, shows it, so it names its subject. Where one press
   decides, each choice is a button: `<button name="action" value="refund">Refund</button>`.
   The element's `data-lf-playground-chosen` then holds what was sent, as JSON, for the page
   to draw. Leave out a box that is only for remarks.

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
Where they answered a question in chat, take it out before you start the work, but leave
the controls they may use again, without its button.

Read `references/harnesses.md` outside Claude Code before your first turn ends, and before
you hand page work to a subagent; `references/serving-pages.md` when someone who will read
the page can't reach its address, such as the user on their phone; and
`references/conversation-loop.md` for work that goes on after your turn.
