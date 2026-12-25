# Serving and handoff

## Serve and claim

Serve a page with `leaf server start <page>`: it activates saved source, connects
delivery for this session, prints JSON with the keyed `url`, how much Questions and Tasks
hold (`questions`, `tasks`) and `source_error`, and returns. Don't run `leaf server run` in a
turn, since it blocks. A start refuses a page another live session holds: once the user
asks for that page here, take it over with `leaf page claim <page>`. See
`serving-pages.md` for unreachable URLs, `--host`, keys, and lifetimes.

## Hand over the page

Before handing over, fix a non-null `source_error`; the counts aren't reliable until you
do. Reconcile both lists (`conversation-loop.md`, "Questions and Tasks") if a count
differs from what you expect, if `tasks` is nonzero, if the page asks for something no
widget records, or if you are handing over a review with proposals.

From the first handoff on, each turn's final message sends the user to the page, which
holds the options, findings, answers and results. If chat gives them too, the user reads
them twice or never opens the page. So say in two or three sentences what is ready or
done, what is theirs to do next, if anything, and what they should know before they rely
on it:

- “Three ways to page the orders list are ready to compare: <url>. Pick one and I'll
  build it with tests, uncommitted. Nothing in the repository has changed yet.”
- “Paging by cursor is built, uncommitted on `main`, and its tests pass: <url>. I haven't
  run it against the production data. The page asks whether to commit it.”

Put a question you'd ask next, such as whether to commit, on the page.

Give the exact page URL (exports give their file URL; harnesses with an embedded panel
use their handoff link). Where the page shows what changed, one line beside the URL is
enough. In Claude Code, a message you send before a tool call keeps its URL only if it
is under 200 characters: longer text reaches the user as a summary without it.

A URL on `127.0.0.1` opens only in a browser on this machine, which a user sitting at it
needn't be told, and one on another address opens only where the network reaches it.

`leaf server start <page> --host <name>`, with this computer's name on a network, opens
every Leaf page this computer serves to that network, where anyone who gets the link can
read them all and act on them as the user, so ask first.
`leaf page export <page> --draft -o <file>` makes a copy in one file, which doesn't follow
the page, sends you nothing and locks its controls. For a copy the user will tick off or
fill in as they go, add `--runtime` rather than writing a separate file: plain HTML
controls then work while it stays open, and Leaf's own choices stay locked. An iPhone
previews a file without running its scripts, and neither `<noscript>` nor
`@media (scripting: none)` applies there. Images and widgets drop out, and a link to
another part of the page asks to leave the preview. So use plain tick boxes, and keep what
needs a script, such as a count, `hidden` until the script shows it.

Then end your turn. Your harness watches every page this session holds and delivers
input mid-turn or by waking an idle session, so don't run `leaf wait`. Once the user is
done with the page, run `leaf page close <page>` (`page-checkpoints.md`, "Ending").

## Harness steps

### Claude Code

At first handoff, when Claude Desktop offers its built-in Browser pane (`preview_start`
with `url`, or `browser_repl`), open the keyed URL in a tab beside the chat. If the pane
is unavailable or the user declines access, the chat link is enough.

**Session list (`claude agents`)** holds background sessions, the ones where
`$CLAUDE_JOB_DIR` is set, and files each by the last line of its final chat message, on a
line of its own, outside a code block and at most 200 characters. In one, end with
`needs input: <what you want back>` while Questions holds anything, naming those items, and
with `result: <what you delivered>` once nothing waits on the user and no work is
running. In any other session the line would only repeat your message, so leave it out.

### Codex

When Codex offers `open_in_codex`, open the keyed URL as a browser target beside the
task. A host that starts the task on the page has already opened it. `leaf server start`
connects delivery even when the server is already running, and restarts a stopped
adapter. If it refuses, do as it says before handing over.
