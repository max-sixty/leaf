# Serving and handoff

## Serve and claim

Serve a page with `leaf server start <page>`: it activates saved source, connects
delivery for this session, prints JSON with the keyed `url`, the On lists' counts
(`on_user`, `on_agent`) and `source_error`, and returns. Don't run `leaf server run` in a
turn, since it blocks. Run `leaf page claim <page>` to hold a page this
session did not serve. See `serving-pages.md` for unreachable URLs, `--host`, keys, and
lifetimes.

## Hand over the page

Before handing over, fix a non-null `source_error`; the counts aren't reliable until you
do. Reconcile both On lists (`conversation-loop.md`, "The On lists") if a count differs
from what you expect, if `on_agent` is nonzero, if the page asks for something no widget
records, or if you are handing over a review with proposals.

Tell the user what they can do on the page. From the first handoff on, every turn's final
response includes the exact page URL (progress messages omit it; exports give their file
URL; harnesses with an embedded panel use their handoff link).

When someone who will read the page can't reach its URL, make them a copy at the first
handoff, without waiting to be asked. That may be the user on their phone, a person they
send it to, or whoever gets a scheduled report. A URL on `127.0.0.1` opens only in a
browser on this machine, which a user sitting at it needn't be told, and one on another
address opens only where the network reaches it:

```bash
leaf page export <page> --draft -o <file>
```

The copy is one file that opens on a phone or a computer, and prints. It needs no
connection unless the page loads something from another site. It shows the page as it
stands and keeps nothing done in it, such as a pick or a ticked box, so the user makes
their choices on the page first. It doesn't follow the page: say so, and make a new one
when a change matters to whoever reads it. Send the user the file if your harness can.
Otherwise write it where they can get it from the device they're on, and tell them to
pass it to anyone else who needs it.

When the page asks something of a user who isn't at this machine, ask it in the chat
instead, or serve the page at an address their browser reaches (`serving-pages.md`,
"Unreachable URLs and `--host`").

Then end your turn. Your harness watches every page this session holds and delivers
input mid-turn or by waking an idle session, so don't run `leaf wait`, except when
serving or claiming the page noted `hooks-silent`, which says how. Once the user is
done with the page, run `leaf page close <page>` (`page-checkpoints.md`, "Ending").

## Harness steps

### Claude Code

At first handoff, when Claude Desktop offers its built-in Browser pane (`preview_start`
with `url`, or `browser_repl`), open the keyed URL in a tab beside the chat. If the pane
is unavailable or the user declines access, the chat link is enough.

**Session list (`claude agents`)** files a session by the last line of its final chat
message, on a line of its own, outside a code block and at most 200 characters. While On Me
holds anything, end with `needs input: <what you want back>`, naming those items. Once
nothing waits on the user and no work is running, end with `result: <what you delivered>`.

### Codex

When Codex offers `open_in_codex`, open the keyed URL as a browser target beside the
task. A host that starts the task on the page has already opened it. `leaf server start`
connects delivery even when the server is already running, and restarts a stopped
adapter. If it refuses, do as it says before handing over.
