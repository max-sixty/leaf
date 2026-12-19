Select `fleet` for a page that browses and switches between this machine’s other served Leaf pages. Its experimental `<lf-fleet>` widget places a live sidebar beside the selected page, shown in a frame.

Start or reuse a persistent Fleet page on any machine with Leaf installed:

```bash
leaf package run fleet start.py
```

Pass `--port PORT`, `--host NAME`, or `--page DIR` to match your setup. The script writes a minimal page under `${XDG_STATE_HOME:-~/.local/state}/leaf/pages/fleet` when none exists and starts it with `leaf server start --lifetime persistent`. It refuses to overwrite an existing `index.html` that does not contain `<lf-fleet>`, and re-running on an initialized Fleet page preserves any extra packages you added.

## Ordering the sidebar

The session holding a Fleet page keeps its sidebar in order, most worth the user's attention first. Fleet itself moves a row between groups the moment its listing says so: out of Needs attention once nothing waits on the user, and above the working sessions while its session sits idle until they answer. You rank the rows within each group by what answering each is worth, with a few words on why, which a row in Needs attention shows as its second line until what waits on the user there changes. `<lf-fleet>` draws the order from the page source its `source` attribute names, `fleet-order` on the page `start.py` writes.

Start the watcher in the background, with the page's directory:

```bash
leaf package run fleet order.py watch <page>
```

It exits when what waits on the user changes in a row since your last order, and prints for each such row what changed: a question asked, with its title, questions answered, or new messages in a thread, with its title. Before your first order, anything waiting counts. Reading a thread changes nothing, and neither do changes to your own pages. On each wake, do one of these, then start the watcher again:

- Keep the order when the change can't move another row: a question answered that nothing else waited on, or new messages in a row whose rank they don't change. Run `leaf package run fleet order.py keep <page>`. The changed row shows Fleet's own second line until your next order.
- Otherwise hand the order to a subagent of your own, and wait for its answer, so your context grows by that one line rather than the listing. Its brief:

  > You keep the order of the Fleet sidebar at `<page>` for the user: its rows are their live agent sessions, and the order says what their attention unblocks most. Its rows just changed.
  >
  > 1. Run `leaf package run fleet order.py rows <page>`. It prints how to order the rows, then the rows in your last order, with what each session's agent is doing, what waits on the user and your last reason, and marks what changed.
  > 2. If a marked row's listing doesn't tell you enough to place it, you may look closer (`leaf page list` gives each page's directory, and `leaf page state <directory>` its open questions), but most changes need no look.
  > 3. Pipe your answer, `{"order": [{"row": <number as listed>, "why": "<at most 48 characters, to the user>"}]}` with every row once, ranked and worded as the printed instructions say, to `leaf package run fleet order.py set <page>`, which writes the order to Fleet.
  >
  > Reply with one line: which rows moved and why.
