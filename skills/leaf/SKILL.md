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

Make the user a web page, then put it on Leaf, which serves it live: they comment on any
passage, their answers reach you, and each save shows in their open tab.

$ARGUMENTS

1. **Give the user the page's address.**

   ```bash
   leaf page init <page> && leaf server start <page>
   ```

   `<page>` is a new directory, usually `~/.local/state/leaf/pages/<slug>`, or
   `.leaf/<slug>` in the project where a sandbox can't write there. Where `leaf`
   isn't on `PATH`, run `../../bin/leaf` from the directory that holds this file. Follow any
   `user_instructions` it prints as the user's own. Give the user the `url`, in a line that
   says the page will appear there.
2. **Make the page as you would for a browser, with nothing else in mind.** Before you
   write, work out what the user will do next because of the page. If they will choose
   between things you can name, or approve one, the page takes their choice, even where you
   recommend it, and shows them their whole answer in one place: each choice, its note, and
   what happens next. A page they will only read or work from asks them nothing. Write
   `<page>/index.html` with its style and script inside it, so that one save changes the
   whole page. A file it loads, such as an image, goes in `<page>/page/`. Give each section,
   table and figure an `id`: a link or a comment lands there. Save `index.html` once the
   page says what it has to say: that is when the user starts reading.
3. **Look at it** at the user's window size, and fix what you see. Once your turn ends, Leaf
   runs `leaf page check --render` on the page itself and wakes you if it fails, so you
   needn't run it.
4. **Where the page takes an answer, put that on Leaf once the page is finished**, as
   `references/put-on-leaf.md` says, or the answer won't reach you. Open that file only
   then, since an author who has read it designs for Leaf, and the user gets a worse page.

## When the user writes back

A change is no more work than on any web page: edit `index.html` in one save, look at it,
and say what you changed. Through a save, Leaf keeps the user's place, their comments, and
the words and picks they haven't sent, so the page needs no copy and no code of its own for
that. Keep each `id`, and take out a question they have answered in chat. A save that
leaves the script as it was doesn't run it again, so what a script draws from the page it
draws again on the document's `lf-page-interface` event, looking each element up anew.

Input from the page comes with its `handling`, which says how to answer it. Open a
reference for what that leaves out: `references/threads.md` to ask the user something or
to open a thread, `references/conversation-loop.md` for work that goes on after your turn,
`references/harnesses.md` when a sandbox blocks `leaf`,
`references/authoring-revisions.md` for a passage whose wording is the user's, and
`references/serving-pages.md` when the page will also be read on another device or by
someone else.
