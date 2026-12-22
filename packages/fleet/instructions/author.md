Select `fleet` for a page that browses and switches between this machine’s other served Leaf pages. Its experimental `<lf-fleet>` widget places a live sidebar beside the selected page, shown in a frame.

Start or reuse a persistent Fleet page on any machine with Leaf installed:

```bash
leaf package run fleet start.py
```

Pass `--port PORT`, `--host NAME`, or `--page DIR` to match your setup. The script writes a minimal page under `${XDG_STATE_HOME:-~/.local/state}/leaf/pages/fleet` when none exists and starts it with `leaf server start --lifetime persistent`. It refuses to overwrite an existing `index.html` that does not contain `<lf-fleet>`, and re-running on an initialized Fleet page preserves any extra packages you added. Fleet always has an agent behind it: where no live session holds the page, the script starts one in the current directory that claims it (Claude Code, or `--harness codex` or `--harness antigravity`), and prints it as `agent`.

## Launch requests

Fleet's New session button sends a `launch` action on `lf-fleet`, asking you to start an agent session. Fleet shows the request as a row in its sidebar until the thread that answers it is resolved. Its `detail` holds the user's `prompt` and whichever of `repo`, `harness` (`claude-code`, `codex` or `antigravity`), `branch` and `model` they filled in. Start the session and leave the task itself to it:

1. Decide what they left out: the repository from the prompt's words, such as a path or the name of a repository on this machine, and the harness from the words, or else your own. Where you can't tell which repository they mean, ask instead of launching, as step 3 answers, with `--question` and words such as "Which repository?".
2. Pipe the action's own fields, with yours under them, to the launcher, which prints its result as JSON:

   ```bash
   leaf page events <page> \
     | jq -c --arg id <action id> --arg repo <repository> --arg harness <harness> \
       'select(.id == $id) | {repo: $repo, harness: $harness} + .detail' \
     | leaf package run fleet launch.py <page>
   ```

3. Answer with the result, which opens a thread with your message and puts a few words on the request's row:

   ```bash
   leaf package run fleet answer.py <page> <action id> "Started · Claude Code in leaf" \
     --title "<the task in a few words>" --text "…"
   ```

   On `ok`, say which harness started the session, where (`cwd`) and its `session_id`. Otherwise add `--failed`, with words such as "Couldn't start: folder untrusted", and give the `error` and what would fix it, such as trusting the directory in Claude Code or opening the Codex or Antigravity app, with `--question` where that is the user's to do. The row's words are at most 32 characters.

The row reads "Requested" until you answer this way, whatever you have said in Threads. When the request later stands differently, as once you launch it again after the user fixes what stopped it, reply in its thread and run the script again with the new words alone: `leaf package run fleet answer.py <page> <action id> "<words>"`.

The row stands until its thread is resolved, and the user seldom opens a thread whose row already says how the request ended. So when your answer settles the request, as once a session has started, ended or been sent its message, resolve the thread too (`leaf thread resolve <page> <thread>`, with the id `answer.py` prints): the row leaves the sidebar, and the answer stays in Threads. A request that failed or waits on the user keeps its thread open until it is settled.

A started session stays started. Run a request again only once its error shows the harness refused it, such as an untrusted directory or a missing app, and you have fixed what you can; where the harness may have taken it before the error, as when its answer was lost, look for the session first (`leaf package run fleet sessions.py list`).

## End requests

End session, in each row's `···`, sends an `end` action on `lf-fleet` asking you to end that row's agent session in its harness. Its `detail` names the row's page by `page_key` and `title`, and `leaf page list` gives the session holding that page (`claim_session`, `harness`, `session_cwd`) and the other pages it holds, whose rows go with it.

Fleet asks the user for no confirmation, so you are the check between the press and the end. Ending a session keeps its conversation, but what it leaves unfinished loses the one agent that knows what it is for until someone resumes it: changes in its directory not committed or not pushed, work it is in the middle of, or a question or task on its pages still waiting on the user. Where none of that is at stake, end it. Where some is, tell the user what ending it would leave behind, and end it once they confirm.

```bash
leaf package run fleet end.py <page_key>
```

The script ends the session the way its harness does and prints its result as JSON. Answer as for a launch: with what the script did (`ended`) and the words "Ended", or with `--failed`, its `error` and how the user can end the session themselves, such as archiving a chat the Codex app has open from the app. Where you ask first, the question is the answer, with words such as "End it? Unpushed commits".

## Ask requests

Fleet shows a session only through a page it can read, so the foot of its sidebar lists, under Sessions without a page, every session that its harness's own list says is running and that holds none of the pages Fleet lists. Some never opened a page, some hold a page whose server stopped, and some hold a page that Fleet's Leaf can't read: a session keeps the Leaf it started with until it loads an update (the leaf skill's `references/serving-pages.md`, "Leaf updates"), and each Leaf reads only what a Leaf of its own record format wrote. A row that leaves Fleet while its session still runs moves there too, and needs nothing from you until the user asks.

Ask for a page, beside each of those sessions, sends an `ask` action on `lf-fleet` whose `detail` names the session's `harness`, its id there (`session`) and its `name`. `leaf package run fleet sessions.py list` gives its directory.

Many sessions there at once usually means Fleet's own server runs an older Leaf than theirs. `leaf package run fleet start.py --page <page>` restarts Fleet's server under your own Leaf where another one serves it, and prints the Leaf serving it (`leaf --version` prints yours). Where your own is the older, ask the user in a thread to load the update in your session, such as `/reload-plugins` in Claude Code.

Then write the session a short message, which says it comes from Fleet at the user's request and asks it to make its work show in Fleet. Only the session knows which way it lacks a page Fleet shows, and a page on another Leaf is no more readable to your `leaf page list` than to Fleet, so the message covers each: to show its work on a Leaf page, as the leaf skill says, where it has none; to serve its page again where its server stopped; and to load the Leaf update, such as `/reload-plugins` in Claude Code, where its page serves.

Send the message through the session's harness:

```bash
printf '%s' "<message>" | leaf package run fleet sessions.py send <harness> <session>
```

The script prints its result as JSON. Answer as for a launch: with how it sent the message (`sent`) and words such as "Asked it for a page", or with `--failed`, its `error` and how the user can reach the session themselves. A Claude Code session takes the message as its next prompt where its settings accept messages from other sessions, and otherwise holds it behind a prompt in its terminal, which nothing tells the sender. Codex runs it once the chat's current turn ends, in the user's name, and Antigravity as a message from another agent.

## Ordering the sidebar

As Fleet's agent you also keep its sidebar in order, most worth the user's attention first. Fleet itself moves a row between groups the moment its listing says so: out of Needs attention once nothing waits on the user, and above the working sessions while its session sits idle until they answer. You rank the rows within each group by what answering each is worth, with a few words on why, which a row in Needs attention shows as its second line until what waits on the user there changes. `<lf-fleet>` draws the order from the page source its `source` attribute names, `fleet-order` on the page `start.py` writes.

Once the page is yours, and before you end your turn, start both watchers with the page's directory, each as a background command whose exit wakes you, as a background Bash command does in Claude Code:

```bash
leaf package run fleet order.py watch <page>
leaf package run fleet sessions.py watch <page>
```

The second keeps Sessions without a page current: it reads each harness's list of running sessions every minute and writes the page's `fleet-sessions` data when the list changes, leaving out your own session. It runs until a later `sessions.py watch` of the page takes over, and exits only with the error where a harness or Leaf failed; start it again, and tell the user in a thread where the error comes back. The rest of this section is about the first.

It exits when what waits on the user changes in a row since your last order, and prints for each such row what changed: a question asked, with its title, questions answered, or new messages in a thread, with its title. A row that leaves Fleet wakes no one, and neither does a row whose page no session holds, which Fleet keeps in a band below every held page with something waiting or running; what changed there wakes you once a session holds the page again. Before your first order, anything waiting counts. Reading a thread changes nothing, and neither do changes to your own pages. On each wake, do one of these, then start the watcher again:

- Keep the order when the change can't move another row: a question answered that nothing else waited on, or new messages in a row whose rank they don't change. Run `leaf package run fleet order.py keep <page>`. The changed row shows Fleet's own second line until your next order.
- Otherwise hand the order to a subagent of your own, and wait for its answer, so your context grows by that one line rather than the listing. Its brief:

  > You keep the order of the Fleet sidebar at `<page>` for the user: its rows are their live agent sessions, and the order says what their attention unblocks most. Its rows just changed.
  >
  > 1. Run `leaf package run fleet order.py rows <page>`. It prints how to order the rows, then the rows in your last order, with what each session's agent is doing, what waits on the user and your last reason, and marks what changed.
  > 2. If a marked row's listing doesn't tell you enough to place it, you may look closer (`leaf page list` gives each page's directory, and `leaf page state <directory>` its open questions), but most changes need no look.
  > 3. Pipe your answer, `{"order": [{"row": <number as listed>, "why": "<a few words to the user>"}]}` with every row once, ranked and worded as the printed instructions say, to `leaf package run fleet order.py set <page>`, which writes the order to Fleet.
  >
  > Reply with one line: which rows moved and why.
