# Other sessions, copies and harnesses

`SKILL.md`, "Hand over the page", covers serving a page and handing it over.

## A page another session holds

`leaf server start` refuses a page another live session holds: once the user asks for that
page here, take it over with `leaf page claim <page>`. See `serving-pages.md` for
unreachable URLs, `--host`, keys, and lifetimes.

## Another computer, a phone or a copy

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
