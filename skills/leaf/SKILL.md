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

1. **Make the page as you would for a browser, with nothing else in mind.** Write
   `<page>/index.html`, and put each file it loads in `<page>/page/`, named by a relative
   path such as `page/style.css`. `<page>` is a new directory, usually
   `~/.local/state/leaf/pages/<slug>`.
2. **Look at it** at the user's window size, and fix what you see.
3. **Once it is finished**, and no sooner, read `references/put-on-leaf.md`. It puts the
   page on Leaf and leaves its design alone.

For input from a page that is already on Leaf, read `references/conversation-loop.md` and
`references/harnesses.md` before your first answer, and `references/threads.md` for a
message.
