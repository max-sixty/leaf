Select `fleet` for a page that browses and switches between this machine’s other served Leaf pages.

Its experimental `<lf-fleet>` widget places a live sidebar beside the selected page, shown in a frame. The sidebar lists sessions: a session holding several pages has a row of its own with each page in a row beneath it, a session holding one page has that page's row, and a page no session holds has a row of its own.

Start or reuse a persistent Fleet page on any machine with Leaf installed:

```bash
leaf package run fleet start.ts
```

Pass `--port PORT`, `--host NAME`, or `--page DIR` to match your setup. The script writes a minimal page under `${XDG_STATE_HOME:-~/.local/state}/leaf/pages/fleet` when none exists and starts it with `leaf server start --lifetime persistent`. It refuses to overwrite an existing `index.html` that does not contain `<lf-fleet>`, and re-running on an initialized Fleet page preserves any extra packages you added. Fleet always has an agent behind it: where no live session holds the page, the script starts one in the current directory that claims it (Claude Code, or `--harness codex` or `--harness antigravity`), and prints it as `agent`.

## New sessions

Fleet's New session button starts the session without you: the page's server runs `new-session.ts` on the press. The session starts in the user's home folder, in the harness and model they picked from the box's ⋯, or else in your harness if Fleet starts sessions there and otherwise in Claude Code, with the user's words as its first message, and it finds the repository itself. It starts with a Leaf page that holds those words, so the user can open it and say more at once: Fleet gives a Claude Code session its page, and a session in another harness, which can only take one itself, is told to. Until the user has opened the page it stands under New, above the order you give. The press reaches you as a `launch` action marked `sent: false`, in the next delivery something else causes.

Nobody reads the user's words before the session does. Where you know something it needs and can't find, such as which box on Fleet "this text box" means, send it that as for an ask request.

A start that failed is a question on the page, in a thread that gives the harness's error, and the user replies there once they have fixed what stopped it. Start the session then. From the `launch` action's id the launcher takes the user's words and their page, and resolves the thread:

```bash
echo '{"repo": "<path>", "harness": "<harness>", "branch": null, "model": null}' \
  | leaf package run fleet launch.ts <page> <action id>
```

The repository is one the user's words name, or else the one the task is about, and `~` where you can't tell. The harness is `claude-code`, `codex` or `antigravity`. Give a branch or a model where they name one. Where they picked a harness or a model, the action's `detail` holds it.

A page error that names `new-session.ts` and the action says what stopped the script. Where it names a session, that one has started, so ask it for a page, as for an ask request. Otherwise start the session as above.

## Answering a request

The requests below ask something of you. Each row reads as asked, such as "End requested", until you answer with a script that opens a thread with your message, puts a few words on the row and ends the task the request opened on you:

```bash
leaf package run fleet answer.ts <page> <action id> "Ended" \
  --title "<the request in a few words>" --text "…"
```

Where you couldn't do it, add `--failed`, and give the error and what would fix it, with `--question` where that is the user's to do. The row's words are at most 32 characters. When the request later stands differently, reply in its thread and run the script again with the new words alone: `leaf package run fleet answer.ts <page> <action id> "<words>"`.

The user seldom opens a thread whose row already says how the request ended, so when your answer settles the request, resolve the thread too (`leaf thread resolve <page> <thread>`, with the id `answer.ts` prints): the row's words then leave the sidebar, and the answer stays in Threads. A request that failed or waits on the user keeps its thread open until it is settled.

## End requests

End session, in the `···` of a session's row, which says how many pages it takes where the session holds several, and the × on the row of a session you marked finished ("Ordering the sidebar") send an `end` action on `lf-fleet` asking you to end that session in its harness. The session's row says "End requested" and then your words, and the request has a row of its own only where it failed or asks the user something; close and ask requests show the same way. Its `detail` names one of the session's pages by `page_key`, and the session by `title`, and `leaf page list` gives the session holding that page (`claim_session`, `harness`, `session_cwd`) and the other pages it holds, whose rows go with it.

Fleet asks the user for no confirmation, so you are the check between the press and the end. Ending a session keeps its conversation, but what it leaves unfinished loses the one agent that knows what it is for until someone resumes it: changes in its directory not committed or not pushed, work it is in the middle of, or a question or task on its pages still waiting on the user. Where none of that is at stake, end it. Where some is, tell the user what ending it would leave behind, and end it once they confirm.

```bash
leaf package run fleet end.ts <page_key>
```

The script ends the session the way its harness does and prints its result as JSON. Answer with what the script did (`ended`) and the words "Ended", or with `--failed`, its `error` and how the user can end the session themselves. Where the result says a job's worktree stays, pass that on and leave removing it to the user. Where you ask first, the question is the answer, with words such as "End it? Unpushed commits".

## Close requests

Close page, in the `···` of each page beneath its session's row, sends a `close` action on `lf-fleet` asking that the page close while its session goes on. Its `detail` names the page by `page_key` and `title`; `leaf page list` gives its directory (`page`) and the session holding it (`claim_session`, `harness`).

Only the session holding a page can close it, so ask that session, through its harness as for an ask request:

```bash
printf '%s' "<message>" | leaf package run fleet sessions.ts send <harness> <claim_session>
```

The message says it comes from Fleet at the user's request, names the page by title and directory, and asks the session to settle what the page still owes and then run `leaf page close <directory>`, which refuses while an answer, a report or a task of the session's own is open there. Where the page is the last the session holds, end the session instead, as for an end request, since that is what closing its last page leaves.

Answer as for an ask request: with how the script sent the message (`sent`) and words such as "Asked it to close", which share one line with the page's title, or with `--failed`, its `error` and how the user can reach the session themselves.

## Ask requests

Fleet shows a session only through a page that is being served, so the foot of its sidebar lists, under Sessions without a page, every session that its harness's own list says is running and that holds none of the pages Fleet lists, each as a session's row with nothing beneath it. Some never opened a page, and some hold a page whose server stopped. A row that leaves Fleet while its session still runs moves there too, and needs nothing from you until the user asks.

Ask for a page, a button on the row of each of those sessions, sends an `ask` action on `lf-fleet` whose `detail` names the session's `harness`, its id there (`session`) and its `name`. `leaf package run fleet sessions.ts list` gives its directory.

Then write the session a short message, which says it comes from Fleet at the user's request and asks it to make its work show in Fleet. Only the session knows which way it lacks a page Fleet shows, so the message covers both: to show its work on a Leaf page, as the leaf skill says, where it has none, and to serve its page again where its server stopped.

Send the message through the session's harness:

```bash
printf '%s' "<message>" | leaf package run fleet sessions.ts send <harness> <session>
```

The script prints its result as JSON. Answer with how it sent the message (`sent`) and words such as "Asked it for a page", or with `--failed`, its `error` and how the user can reach the session themselves. A Claude Code session takes the message as its next prompt where its settings accept messages from other sessions, and otherwise holds it behind a prompt in its terminal, which nothing tells the sender. Codex runs it once the chat's current turn ends, in the user's name, and Antigravity as a message from another agent.

## The summary

Summary, the sidebar's first row, shows the goals you give with your order ("Ordering the sidebar"), where each stands, and the questions its sessions ask, which Fleet takes from the listing. The goals with a question come first there and in the sidebar, by how you rank the sessions asking, and Summary shows each of the others as one line under them. A question that takes one pick shows its choices, and a press on one answers it on its own page, whose agent takes it from there. Any other question is answered on its page. Beside them is a chat with you, which lists this page's threads and opens one in the list's place.

## The chat

The user starts a thread for whatever they want to ask or hand over: a quick question about one session, a question across all of them, or work for you. The list puts the threads that wait on them first and then those with a message they haven't read, so they can leave a thread as soon as they have written in it. A thread on a goal or a question of the summary carries, as its anchor's `item`, the goal's `id`, or the question's page key and id with a colon between.

A message of a few bare words, such as "color of the panel", comes from Ask Fleet, the last row of the sidebar's search: the user is looking for the session that did or is doing that work, and the search may not have shown it. Find it by what the words mean, among sessions that have ended too: `leaf page list --all` gives every page with each title it has had, `leaf page events <directory>` what was said on one, and the harness's own transcripts cover a session that held no page. Answer with what came of the work, and link the page that holds it, which `leaf server start <directory> --lifetime persistent` serves again where nobody does.

Answer a message in the thread it was written in, and open with the answer itself in one or two sentences. Find it out yourself where you can: `leaf page state <directory>` on the session's page, its branch and pull requests, its status line. Ask the session only for what those don't say, since a message interrupts its work, and tell the user in the thread that you have asked.

Where a message also raises separate work, open a thread for that work before you start on it, quoting the user's words at its top:

```bash
leaf thread create <page> --title "Slow photo count" <<'EOF'
> and why is the count so slow?

I'm timing it on last night's photos.
EOF
```

Then link it from your answer, by the id `create` prints: `The count has its own thread: [Slow photo count](#thread=<id>).`

Under a thread's title, the list shows two lines: the one you gave with `--running` while you work on it, and otherwise the start of its latest message. Where you asked the user something with `--question`, it shows the start of that message, or the heading of a choice in it, so put the question first.

Leaf titles a thread the user starts from its first message. Give it a better title once you know what it is about (`leaf thread edit`), and do what the user says about their threads: rename one, give part of one a thread of its own, or join two. To join two, keep the one holding the work: write in it what the other settled and left open, link it from the other's last message, and resolve the other. Offer to join two when they turn out to be one piece of work, and wait for their word, since they may be reading either.

Resolve a thread with your answer where it leaves nothing open. The list keeps it among the unread ones until the user has read the answer, and a reply opens it again.

## Ordering the sidebar

As Fleet's agent you also keep its sidebar in order, most worth the user's attention first. You rank sessions, each with every page it holds; Fleet orders a session's pages beneath it itself, and keeps a page no session holds in a band of its own. Fleet moves a session the moment its listing says so: out of Needs attention once none of its pages asks the user anything, and into Unread while one holds messages they haven't read. Your rank sets the order otherwise. A session you mark finished, because it has done what the user asked and left nothing going, stands under Finished until it takes another turn or something waits there, with an × that asks you to end it. With each session's rank you write a few words on why, which its row there shows as a second line until what waits on the user in the session's pages changes, or for as long as it stands under Finished. The row then shows the title of a question or thread waiting there, until your next order. You also give the goals the sessions serve, each with a line on where it stands now, and Fleet groups both the sidebar and Summary by them; the user can group the sidebar by what needs attention or by repository instead. Ask nobody to confirm the goals: the user corrects one by saying so. `<lf-fleet>` draws the order from the page source its `source` attribute names, `fleet-order` on the page `start.ts` writes.

Once the page is yours, and before you end your turn, order the sessions yourself, as the subagent below does, so the page has goals to show. Then start both watchers with the page's directory, each as a background command whose exit wakes you, as a background Bash command does in Claude Code:

```bash
leaf package run fleet order.ts watch <page>
leaf package run fleet sessions.ts watch <page>
```

The second keeps Sessions without a page current, and the changes each session's row and `···` show: it reads each harness's list of running sessions every minute and writes the page's `fleet-sessions` data when the list changes, with the models each harness offers, which New session lists. Your own session is in it too, named as `agent`, since you can hold other pages and a new session starts in your harness unless the user picks another. With each session it keeps what the session has changed: the lines added and removed in the worktree it works in, or in each worktree and branch its agent named with `leaf session set`, and whether they have landed on the default branch. It reads those again only once the session has acted or the branch on `origin` has moved, and never fetches. Where a session's changes are missing because its repository has no `origin/HEAD`, run `git remote set-head origin --auto` there. It also takes the request for a new session off its row for good once that session has held a page or ended, so without it such a row can come back under New. It runs until a later `sessions.ts watch` of the page takes over. Where a harness or Leaf fails, the page keeps its last list and the script tries again each minute. It exits with the error where its first reading fails or the failures go on for several minutes: start it again, and tell the user in a thread where the error comes back. The rest of this section is about the first.

It exits when a page asks the user a question, and prints what changed in each session since you last looked: questions asked, with their titles, how many questions left the queue (answered, withdrawn, or handed back to the page's agent by a task that gates it or a thread awaiting its reply), and new messages in a thread, with its title. An answer or a message alone doesn't wake you, since Fleet itself moves a session nothing waits in any more, and each wake costs a reading of your whole conversation. A question on a page of your own never wakes you, and one on a page no session holds, which Fleet keeps in a band below every session with something waiting or running, wakes you once a session holds the page again. On each wake, do one of these, then start the watcher again:

- Leave the order as it is when the question can't move another session or change what a goal says. The changed session shows the title of what waits there until your next order.
- Otherwise hand the order to a subagent of your own, and wait for its answer, so your context grows by that one line rather than the listing. Its brief:

  > You keep the order of the Fleet sidebar at `<page>` for the user: it lists their live agent sessions, and the order says what their attention unblocks most. What waits in their pages just changed.
  >
  > 1. Run `leaf package run fleet order.ts rows <page>`. It prints how to order the sessions, then the sessions in your last order, each with its pages, what its agent is doing on each, what waits on the user there and your last reason and goal, and marks what changed.
  > 2. If a marked session's listing doesn't tell you enough to place it, you may look closer (`leaf page list` gives each page's directory, and `leaf page state <directory>` its open questions), but most changes need no look.
  > 3. Pipe your answer, `{"goals": [{"id": "<a short word>", "title": "<the goal>", "says": "<where it stands>"}], "order": [{"row": <number as listed>, "why": "<a few words to the user>", "goal": "<its goal's id, or null>", "finished": true}]}`, worked out as the printed instructions say, to `leaf package run fleet order.ts set <page>`, which writes the order to Fleet.
  >
  > Reply with one line: which sessions moved and why.
