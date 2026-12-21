Select `fleet` for a page that browses and switches between this machine’s other served Leaf pages. Its experimental `<lf-fleet>` widget places a live sidebar beside the selected page, shown in a frame.

Start or reuse a persistent Fleet page on any machine with Leaf installed:

```bash
leaf package run fleet start.py
```

Pass `--port PORT`, `--host NAME`, or `--page DIR` to match your setup. The script writes a minimal page under `${XDG_STATE_HOME:-~/.local/state}/leaf/pages/fleet` when none exists and starts it with `leaf server start --lifetime persistent`. It refuses to overwrite an existing `index.html` that does not contain `<lf-fleet>`, and re-running on an initialized Fleet page preserves any extra packages you added. Fleet always has an agent behind it: where no live session holds the page, the script starts one in the current directory that claims it (Claude Code, or `--harness codex` or `--harness antigravity`), and prints it as `agent`.

## Launch requests

Fleet's New session button sends a `launch` action on `lf-fleet`, asking you to start an agent session. Fleet shows the request as a row in its sidebar until the thread that answers it is resolved. Its `detail` holds the user's `prompt` and whichever of `repo`, `harness` (`claude-code`, `codex` or `antigravity`), `branch` and `model` they filled in. Start the session and leave the task itself to it:

1. Decide what they left out: the repository from the prompt's words, such as a path or the name of a repository on this machine, and the harness from the words, or else your own. Where you can't tell which repository they mean, ask in a thread rather than launching, and record it as the answer (step 4).
2. Pipe the action's own fields, with yours under them, to the launcher, which prints its result as JSON:

   ```bash
   leaf page events <page> \
     | jq -c --arg id <action id> --arg repo <repository> --arg harness <harness> \
       'select(.id == $id) | {repo: $repo, harness: $harness} + .detail' \
     | leaf package run fleet launch.py <page>
   ```

3. Open a thread with the result: `leaf thread create <page> --title "<the task in a few words>" --text "…"`. On `ok`, say which harness started the session, where (`cwd`) and its `session_id`; otherwise give the `error` and what would fix it, such as trusting the directory in Claude Code or opening the Codex or Antigravity app, with `--question` where that is the user's to do.
4. Record how the request stands, naming the thread by the id `leaf thread create` printed:

   ```bash
   leaf package run fleet answer.py <page> <action id> <thread id> "Started · Claude Code in leaf"
   leaf package run fleet answer.py <page> <action id> <thread id> "Couldn't start: folder untrusted" --failed
   ```

   The request's row shows those words, at most 32 characters, and opens the thread. Until you record an answer it reads "Requested", whatever you have said in Threads. Record it again whenever it changes, as when you launch the request again after the user fixes what stopped it.

A started session stays started. Run a request again only once its error shows the harness refused it, such as an untrusted directory or a missing app, and you have fixed what you can; where the harness may have taken it before the error, as when its answer was lost, look for the session first (`claude agents`, or the Codex or Antigravity app).

## End requests

End session, in each row's `···`, sends an `end` action on `lf-fleet` asking you to end that row's agent session in its harness. Its `detail` names the row's page by `page_key` and `title`, and `leaf page list` gives the session holding that page (`claim_session`, `harness`, `session_cwd`) and the other pages it holds, whose rows go with it.

Fleet asks the user for no confirmation, so you are the check between the press and the end. Ending a session keeps its conversation, but what it leaves unfinished loses the one agent that knows what it is for until someone resumes it: changes in its directory not committed or not pushed, work it is in the middle of, or a question or task on its pages still waiting on the user. Where none of that is at stake, end it. Where some is, tell the user in a thread what ending it would leave behind, and end it once they confirm.

```bash
leaf package run fleet end.py <page_key>
```

The script ends the session the way its harness does and prints its result as JSON. Answer in a thread and record it as for a launch: with what the script did (`ended`), such as "Ended", or with its `error` and how the user can end the session themselves, such as archiving a chat the Codex app has open from the app. A question about what ending it would leave behind is an answer to record too, such as "Unpushed work: end it anyway?".

## Ordering the sidebar

As Fleet's agent you also keep its sidebar in order, most worth the user's attention first. Fleet itself moves a row between groups the moment its listing says so: out of Needs attention once nothing waits on the user, and above the working sessions while its session sits idle until they answer. You rank the rows within each group by what answering each is worth, with a few words on why, which a row in Needs attention shows as its second line until what waits on the user there changes. `<lf-fleet>` draws the order from the page source its `source` attribute names, `fleet-order` on the page `start.py` writes.

Once the page is yours, and before you end your turn, start the watcher with the page's directory as a background command whose exit wakes you, as a background Bash command does in Claude Code:

```bash
leaf package run fleet order.py watch <page>
```

It exits when what waits on the user changes in a row since your last order, and prints for each such row what changed: a question asked, with its title, questions answered, or new messages in a thread, with its title. A row that leaves Fleet wakes no one. Before your first order, anything waiting counts. Reading a thread changes nothing, and neither do changes to your own pages. On each wake, do one of these, then start the watcher again:

- Keep the order when the change can't move another row: a question answered that nothing else waited on, or new messages in a row whose rank they don't change. Run `leaf package run fleet order.py keep <page>`. The changed row shows Fleet's own second line until your next order.
- Otherwise hand the order to a subagent of your own, and wait for its answer, so your context grows by that one line rather than the listing. Its brief:

  > You keep the order of the Fleet sidebar at `<page>` for the user: its rows are their live agent sessions, and the order says what their attention unblocks most. Its rows just changed.
  >
  > 1. Run `leaf package run fleet order.py rows <page>`. It prints how to order the rows, then the rows in your last order, with what each session's agent is doing, what waits on the user and your last reason, and marks what changed.
  > 2. If a marked row's listing doesn't tell you enough to place it, you may look closer (`leaf page list` gives each page's directory, and `leaf page state <directory>` its open questions), but most changes need no look.
  > 3. Pipe your answer, `{"order": [{"row": <number as listed>, "why": "<a few words to the user>"}]}` with every row once, ranked and worded as the printed instructions say, to `leaf package run fleet order.py set <page>`, which writes the order to Fleet.
  >
  > Reply with one line: which rows moved and why.

## Sessions on an older Leaf

Fleet lists every session that still runs, but a session keeps the Leaf it started with until it loads an update (the leaf skill's `references/serving-pages.md`, "Leaf updates"), and a newer Leaf may not read what an older one records. Fleet can then drop that session's row, or show its agent as not on the page, while it still works. You learn of a dropped row when the user asks after a session. A row also leaves when its session ends, so first check that the session's harness shows it running (`claude agents`, or the Codex or Antigravity app). If it does, bring it back: tell the user in a thread which session it is and how it loads the update, such as `/reload-plugins` in that Claude Code session, which `claude attach <id>` opens when it runs in the background.
