---
name: leaf
description: Builds a live page for the user to inspect, explore and act on the work. Use for findings, options or reviews instead of a chat write-up, for live progress or interactive tools, and for input from a Leaf page.
allowed-tools:
  - Bash(leaf:*)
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
2. **Make the page as you would for a browser, with nothing else in mind.** Write
   `<page>/index.html`, and put each file it loads in `<page>/page/`, named by a relative
   path such as `page/style.css`. Give each section, table and figure an `id`: a link or a
   comment lands there. Where the user decides something, the page then shows them their
   whole answer in one place: each choice, its note, and what happens next. Save
   `index.html` once the page says what it has to say: that is when the user starts reading.
3. **Look at it** at the user's window size, and fix what you see. Each save shows in the
   user's open tab.
4. **Put it on Leaf once it is finished**, as `references/put-on-leaf.md` says: it takes the
   user's answers through Leaf and leaves the design alone. Open that file only then, since
   an author who has read it designs for Leaf, and the user gets a worse page.

For input from a page that is already on Leaf, read `references/conversation-loop.md` and
`references/harnesses.md` before your first answer, and `references/threads.md` for a
message.
