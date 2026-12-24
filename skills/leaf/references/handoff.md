# Serving and handoff

## Serve and claim

Serve a page with `leaf server start <page>`: it activates saved source, connects
delivery for this session, prints JSON with the keyed `url`, how much Questions and Tasks
hold (`questions`, `tasks`) and `source_error`, and returns. Don't run `leaf server run` in a
turn, since it blocks. Run `leaf page claim <page>` to hold a page this
session did not serve. See `serving-pages.md` for unreachable URLs, `--host`, keys, and
lifetimes.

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
use their handoff link). Progress messages omit it. Where the page shows what changed, one
line beside the URL is enough.

A URL on `127.0.0.1` opens only in a browser on this machine, which a user sitting at it
needn't be told, and one on another address opens only where the network reaches it.

When the user will read the page where its URL doesn't open, as on their phone, ask
once, as you give them the URL, whether to open it to their network. Say that the link
opens every Leaf page this computer serves to a network, not only this one, so anyone who
gets it there can read them all and act on them as the user. On a yes, run
`leaf server start <page> --host <name>`, with this computer's name on that network, and
give them the new URL in chat. Until then, once the page is ready, give them a copy to
read.

Make a copy at the first handoff when the request says that someone else will read the
page or that it's for a phone, or when the user won't be there, as with a scheduled
report:

```bash
leaf page export <page> --draft -o <file>
```

The copy is one file that opens on a phone or a computer, and prints. It needs no
connection unless the page loads something from another site. It keeps nothing done in
it, such as a pick or a ticked box, so the user makes their choices on the page first.
It doesn't follow the page: say so, and make a new one when the user asks or says it's
ready to send, not after each change. Send the user the file if your harness can.
Otherwise write it where they can get it from the device they're on.

When the user reads a copy, ask them in the chat what the page would ask, and say there
what came of it.

Then end your turn. Your harness watches every page this session holds and delivers
input mid-turn or by waking an idle session, so don't run `leaf wait`, except when
serving or claiming the page noted `hooks-silent`, which says how. Once the user is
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
