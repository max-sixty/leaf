# Session lifetime, delivery, and work in hand

How Leaf decides which session holds a page, whether that session is at work on it, and
how the user's input reaches the session's next turn. The modules named here say how
each part works.

## Page activity

### Sessions, turns and claims

One lifecycle record per session (`schemas.ts`) holds its **owner**, its current
**generation** and its latest **turn**. A claim names a generation. A prompt or a claim
after the session ended starts a new one, a resume can take up the one it left, and a
session that carries on from another, as after `/clear`, starts with its pages ("Serving
again").
The owner is what keeps the session alive: a process, or something that outlives one,
such as a background job's record, a Claude Code terminal's saved conversation, a desktop
chat, or a T3 Code thread (`ownerLives`).
A Codex terminal's thread runs in a background process that Codex replaces as it updates.
Codex holds a lock on a thread while any process has it loaded, and that lock is the
owner. Codex unloads a thread a minute after both its last window has closed and its
turn has ended, and until then it takes input. It tells each connected client when it
has, and the session's adapter then ends the session. A process being replaced drops its
clients without a word, so a lock let go of with no such word counts as held for 30
seconds more (`RESTART_GRACE`).
A conversation of Antigravity's desktop app or `agy` lives until it is archived or
deleted. Its owner names the process that last ran it. The app opening again, or the next
prompt after `agy` opens the conversation again, changes that process and keeps the
generation, so the conversation goes on holding its pages.
When a harness process exits, or says it has ended a session it owned, that session ends.
`leaf session end` ends a session whatever its owner. It is for one that stopped in a
way Leaf can't see, such as a background job that `claude stop` stopped. A session whose
owner outlives the process only has its turn closed, and it goes on holding its pages. A
Claude Code terminal's session does so only while it has pages to hold, and its owner then
names no process until something runs the conversation again.
Codex's word that a session ended can reach Leaf seconds late, after the user has
resumed that session, so it ends nothing once a later turn has opened. Codex also gives
it for every terminal thread as that background process restarts, so it does nothing to a
session that such a thread owns. Nor does it in a session whose host starts the turns
through Codex's App Server, where the host or Codex's Stop hook closes each turn.

A turn is opened by a prompt, a claim that starts a generation, a host that drives App
Server, or a hook or Codex transcript that names a new turn, and takes the harness's own
id, if any. The agent's acknowledgement of a delivery opens one too, since it proves the
agent is running even if its prompt hook failed, but not where the harness names its own
turns. A Stop or Interrupt hook, transcript or host closes a turn. A turn id that has
closed never reopens. A command acts in its session's turn, even one a subagent ran.
Whether a turn is running now is `claimantTurn`'s to say (`records/activity.ts`), since
an interrupted turn can still read open.

A page has at most one **claim** (`claims.ts`), which names the session and generation
that receive its input. `leaf server start` from an agent harness, `leaf page claim`,
the prompt hook and a start hook that takes a page publish one. It stops counting when
the page is closed or released, another session claims the page, or its generation or
owner ends. Ending a generation is one write to the session's record, so it ends every
claim the session holds without touching a page. A page with a persistent server is
often held by nobody, and its input then waits until a session claims it.

`isActive` says whether a claim may take new input. Recording that the session took or
answered some input needs less: the claim must name the session, and the session must
not have ended (`namesSession`). The claim may be of an earlier generation, because a
session that restarts takes its pages back one at a time.

### Activity

`records/activity.ts` is the one reading of the agent's side of a page. `/api/state`,
`leaf page state`, the hooks and `leaf page close` take its answer, and the browser
paints it without deciding again. It weighs the agent's own word against evidence:

- **The agent's word**: a start says it has an item in hand, and a `handoff` that it
  has put everything down ("Workflows and tasks").
- **The turn's stamps**, and whether it was cut short (`cut`), by the user's interrupt, a
  request that failed or the end of the process that ran it. The hook or transcript that
  hears the turn end records that, as does whatever records that the process ended. T3
  Code, which has neither, says it of its latest run (`liveTurn`). Antigravity runs its
  Stop hook at every other end of a turn but not at the user's interrupt, so a turn still
  open once its own record says the conversation is idle was cut, and the next prompt's
  hook records that (`silentInterrupt`). An open turn is believed for 15 minutes after its
  last prompt, handoff or start of the session's own, and on Codex after each tool call.
  Past that, Leaf reads the turn as not running but doesn't say it ended.
- **The harness's own record**, read live (`liveTurn`; a Codex terminal's is what the
  session's adapter last heard, and T3 Code's turns and pending runtime requests come
  from its `statev2.sqlite`), which adds what no hook sees: a dialog open in the agent's
  terminal, Antigravity or T3 Code thread, and a session still busy after its turn
  closed. No harness says which page or input a step was for, so
  its word that the session is busy stays the session's (`step`), and never puts a page or
  a message at work. An interrupt or a dialog does reach messages: an unanswered update
  that the interrupted turn took in and hadn't started reads `stopped`, and work the turn
  has in hand reads as waiting on the dialog, as does each update the agent hasn't
  started, since nothing reaches the agent before the user answers.
- **Leases.** A kernel lock proves that a server, a watch or an adapter is running. Its
  file, or a record naming it, proves nothing. A watch counts only where the Leaf
  running it speaks this page protocol, since a Leaf at any other protocol can't read
  or deliver from the page. On Codex, the adapter holds the session's `.wait` lease with
  JSON install provenance and protocol metadata, distinguishing it from a standalone
  watch (which writes only the protocol number).
- **Delivery receipts** prove how far a delivery got, and never that work began.

The page reads one of four states, the first that holds:

- `running`: a session holds the page, and has an item of it in hand or has taken an
  update into its running turn.
- `stalled`, with the session taking no step: an update's turn has gone silent; an update
  is stopped or undelivered and nothing takes input; or the turn was cut short with an
  update it took in unanswered or something it started. Nothing goes on with that until the user says so, so the page and each such
  item say it stopped. Where a request failed, as at a usage limit, the page also gives
  what the harness told the user of it (`failure`). Where the harness shows the session
  still busy, as Claude Code does for a fork or a subagent, what the turn started stands
  until that ends. A command still running in the background doesn't count, since it may
  be a server that never ends.
- `waiting`: an update is owed an answer, or one of the agent's own tasks is open and is
  neither set for later nor waiting on a step.
- `idle`: none of these.

Those are the page's own. `step` says what its session is doing now, whichever page that
is for: `working`, at work in the `background` after its turn closed, or at a dialog in
its own window (`awaiting_user`), which only the user can answer, and which names the
`call` it asks about where Claude Code's permission hook said it. Every page the session
holds serves the same one. So a view that lists pages by session, as Fleet does, says it
once, on the session, and a finished page of a busy session reads `idle`. The panel on a
page reads both, since its status is the agent's. While the session works, a `running`
page also serves `doing`: the Bash call the session is making in its open turn, or made
last while it makes no other, where that is newer than the agent's line, in the words
the agent gave it. Only Claude Code records them. A call Claude Code refused opens no
dialog the user can answer from the page. The page says it was refused (`refused`) from
the end of that turn until the agent answers each update the turn took in or started, or
another turn begins.

Beside those, `presence` says whether anyone would take input (`here`, `away` between
turns, or `gone` when no session holds the page), and `intervention` names what else
only the user can do: prompt an idle session (`nudge`), or ask a session to claim the
page (`reclaim`). Another page learns this page's activity only from the
listing that this page's own server publishes (`serving/listing-publisher.ts`).

### Workflows and tasks

An update is one input the user hands over, such as a message or an answer on a widget.
Each has a **workflow**, which says how far its delivery has got, and may open a
**task**, which says who must act on it next. The agent also opens tasks of its own
(in `records/workflows.ts` and `records/tasks.ts`). A task stays owed across turns and session
endings. An answer settles one that an update opened, and a terminal `task_status` ends
one of the agent's own.

A start (a `running` status on a task or update, or a progress message carrying `start`)
is the agent's word that it has an item in hand. It ends when:

- the item is answered or ended, or a non-`running` `task_status` moves it;
- a `handoff` follows it, or a newer start on the item replaces it;
- the turn that wrote it is cut short, by the user's interrupt or a request that failed.
  The session remembers each such turn (`cutTurns`), so a later prompt doesn't revive the
  start. Where a subagent or fork works on past the interruption (`worksPast`), the start
  stands until the harness shows the session at rest;
- the generation of the session that wrote it ends, or the process that ran a Claude Code
  or Antigravity conversation does, as when the user closes the terminal or a run that
  answered a comment is over. Neither a later generation under the same session id nor a
  resume that takes this one up again revives it;
- another session takes the page. The start counts again if the session that wrote it
  takes the page back in the same generation. A session that publishes its claim again
  takes nothing, so other sessions' starts stand.

A turn that ends by itself doesn't end a start, and neither does a harness's report that
background work finished: such a report doesn't say which item the work was for, and
some never arrive. So that a forgotten start doesn't show as "On it" for ever, each
prompt lists the items the agent has marked running, with their ages. A start that a
session other than the one holding the page writes while it is held counts only for 15
minutes, unless a newer start on the item renews it, since nothing tells the page what
became of that session.

`leaf page close` refuses while the page holds input nobody acknowledged, an update
still owed an answer (even one the agent has in hand), or an open task of the agent's
own, because closing settles none of them.

An update with no delivery receipt is `undelivered` at once while the session is away,
and after 2 minutes otherwise. One whose turn was seen to end without an answer is
`stopped`, and one Leaf merely lost sight of is `quiet`. These are the agent's to
recover from. Only a harness's failure answer (`failAnswer`) hands an update back to the
user.

## Watchers

While a turn runs, the harness's hooks hand new input into it between its steps, on
Claude Code and Codex at the next tool boundary (`hook-transport.ts`). Between turns,
something has to notice the input and open a turn for it. A session has at most one
watcher, which covers all its pages. Whatever carries the input hands over the same
delivery
(`../../skills/leaf/references/conversation-loop.md`, "Delivered event batches"),
holding what `deliverable` (`delivery.ts`) says the session may take. That includes
updates that the session holding the page before took and left unanswered.

- **Claude Code**: a background hook (`hooks/scripts/background-watch.ts`) that each
  prompt and each Stop starts, which has the session's process watch and wakes the
  session by exiting 2 ("One process for each session"). A watch started by
  a prompt waits while that prompt's turn runs. If the user interrupts the turn, the
  watch goes on and wakes the session for new input, and never for what the turn took and
  left, which waits for the user ("Nudging a session with no watcher"). It is a hook because Claude Code
  stops a background command after two hours and a hook only at its own `timeout`. A
  plain `claude --print` run has no watch.
- **Pi**: the same watch, which Leaf's extension (`hooks/pi.ts`) starts as the session
  starts and, in place of the last, as each run settles.
- **Antigravity**: no watch. As the page's server admits the input, it sends an idle
  conversation a message (`agentapi send-message`), and the `PreInvocation` hook hands
  over the input before the turn's first model step. The address it sends to belongs to
  Antigravity's Language Server process, stored in one `0600` per-PID record
  (`antigravity/<pid>.json`) rather than per-session state. Antigravity Desktop's
  sidecar publishes that record at startup, and any `leaf` command that reads the harness
  environment (`Harnesses.fromEnv`) refreshes it when absent or changed. Where neither
  has, Leaf takes the address from the file the desktop app itself writes as it starts
  (`daemon/hub_*.json` in its data directory). So input sent while the app is closed
  counts as queued, and the page's server sends it once the app opens. `agy` writes no
  such file and hooks receive no address, so after an `agy` restart the prompt hook asks
  the agent once per process to run `leaf server start`. A wake that cannot send for want
  of an endpoint or `agentapi` notes a deduplicated `wake_failed` observation on the page.
- **T3 Code**: no watch and no hooks. The thread stays the session's owner until archived
  or deleted in `statev2.sqlite`, surviving provider idle evictions and provider switches.
  When input waits and the thread is idle with no pending runtime request dialog, the
  page's server records a delivery and wakes the thread via `t3 thread send`, quoting the
  user and pointing at `leaf delivery read <id>`. Reading that delivery reconciles the
  session's turn to T3 Code's latest run id and acknowledges the batch.
- **Codex**: the adapter (`codex-adapter.ts`), a detached process, one for each Codex
  session. It queues a pointer to the delivery as the session's next message. It lasts
  as long as the session holds a page, whatever the pages' status, because Codex's
  desktop app unloads an idle chat without ending it. It starts only where this
  machine's Codex keeps the session's transcript, since `codex queue` reaches no other
  session. Codex Cloud keeps it elsewhere and runs no hook, so there the agent runs `leaf
  wait` in its turn, and input that arrives after the turn waits for the user's next
  message. In a terminal, Codex starts no queued message from the user's interrupt until
  they write there. Until then the adapter queues nothing and the page reads the session
  as `away`, which asks the user to write there, and their prompt's hook hands over what
  waits. Codex starts no other turn for an update whose turn it gave up on, as at a
  usage limit, so the adapter answers that update with what Codex said (`failAnswer`),
  and the user's next message there starts a turn.
- **A host that drives App Server**, as the website's container does, starts each turn
  itself (`worker/server/agent.ts`).
- **`leaf wait`**, run by the model on any harness. It prints each delivery, and
  `leaf delivery ack` confirms it.

The claim records the harness by name. Code asks `Harnesses` (`harnesses/`) how that
harness behaves rather than comparing names.

### The hook

Each harness registers its own hooks: `hooks/claude-code.ts` with `hooks/hooks.json`,
`hooks/codex.json`, `hooks/pi.ts`, and `hooks.json` for Antigravity. The registration
names the harness and the payload names the session, because a hook may inherit the
environment of another harness, as when one was started from inside the other.
`hooks.ts` owns what a hook does before it reads a page, and `hook-transport.ts` what it
adds to a turn.

**Claude Code's module hands the input over** (`hooks/claude-code.ts`), through events
Claude Code raises for every user's plugins. Its Stop only closes the turn, since none
of those events continues one: the watch opens the next turn for what waits. Where the
module paused, or Claude Code never loaded it, no watch runs, and the page's server
wakes the idle session for input ("Nudging a session with no watcher"). Its message
names `leaf wait`, which hands the input over, if no hook has run or its last wake
opened no turn.

**When Stop keeps a turn going.** Elsewhere it does so for a page whose layer record
could not be renewed, or whose source fails the checks once it was
(`../source/layer-registry.md`). It also does so for a page whose next input nothing
would carry (`watcherLive`), such as a Codex session's with no adapter, unless that page
is a developer preview (`isPreview`) with no input waiting. Where no watch follows the
turn, it does so as well for new input that needs an answer, for each unanswered update
that the agent doesn't have in hand, and for each of the agent's own tasks that is
waiting or stalled. On leaf.page, where nothing the agent does outlasts its turn
(`endsWithTurn`), it does so for an unanswered update in hand too. Once Stop has kept a
turn going, it does so again in that turn only for new input that needs an answer.
Where a watch does follow, the turn ends on the answer it wrote, and the watch opens
another turn for what it left. That answer is then the turn's last message, which is all
that Claude Code's focus view shows. Codex's terminal prints whatever Stop hands the turn
over the answer, so there Stop hands a pointer, and only for one the turn was given and
never read or for input that no adapter would carry. The adapter opens another turn for
the rest.

**A reminder comes once.** It names the item and what the agent can do about it, and
isn't given again until the item moves: a new delivery of it, a change of its status, or
a start on it where none stood (`reminded`). The watch or hook that names the item
records a delivery receipt, which Stop, the watch and a nudge all read, so they can't
wake the session one after another for the same thing. An unanswered update is the one
item that Stop raises again: where no watch follows, the first Stop of every turn names
it until the agent starts on it or answers.

**Delivery receipt and acknowledgement are separate.** A receipt says a turn was handed
the input. An `ack` says the agent's side has it, and only then does the page's
acknowledgement cursor move past it. Pi and Antigravity have the context once the hook
returns, so the hook records both. Claude Code and Codex can still drop a hook's output
when the user interrupts, so their ack waits until the session's transcript shows the
input, and input that never appears there becomes deliverable again. A hook that can't
show the model a whole delivery hands over a pointer, and reading it with
`leaf delivery read` acknowledges it.

**Lines for the agent's next step.** What Leaf did on the agent's behalf, and what a
command noted, waits in the session's queue for its next prompt or tool boundary, or on
Pi for its next input (`agent-queue.ts`). A line never wakes an idle session.

### Serving again

A session that is resumed finds its pages' servers retired and its claims naming an
owner that has gone. Resuming it is enough to bring the pages back. On Claude Code the
start hook takes up the generation the session left, now owned by the new process, and
starts the server of each page the session still means to serve (`reconnect.ts` says
which those are). It publishes no claim, since the session's own claims count again, and
opens no turn, so the page reads as held by a session between turns. The hook runs
beside the resuming session, so nothing waits for the servers. The page's server
then wakes the session for input that never reached it ("Nudging a session with no
watcher").

A harness can also move a conversation to a session with a new id, ending the one it was
in, as Claude Code does when the user exits to the background. The new session's start
hook takes every page the earlier one held, then serves them as a resume does. It goes
by the harness's own record that the conversation was moved, and ends the earlier
session by that word where its SessionEnd hasn't reached Leaf yet, so the two can come
in either order. A copy, such as a fork of a session that goes on running, has no such
record and takes nothing. The agent hears of a page the hook couldn't take.

`/clear` on Claude Code also ends the session and starts another, in the same process,
and the new one's start hook takes the pages the same way. Claude Code names the session
it cleared only as that one ends, so Leaf's module passes the name on (`LEAF_CLEARED`).
Where another terminal has since resumed the cleared session, its pages stay there. The
hook also tells the new agent that the pages come from a conversation it hasn't seen,
and where that one's transcript is, since what the user limited there still holds.

A session whose page a start takes, whether after a clear, a move or a resume, lists that
page in its own state (`movedPages`). When it's resumed, it takes back each page it
lists whose holder has ended or, in a terminal, has been closed, and the page leaves its
list only once taken. A page that another running session holds stays there.

Before it opens the turn, the prompt hook takes back and serves each such page that
isn't up, as where no start hook ran or a start was refused. The agent hears only of a
page whose start was refused then. A start still under way when the hook must end goes
on without it. Only on Claude Code does a start hook bring the pages back; on the other
hooked harnesses the prompt alone does. T3 Code has no prompt hook, so a retired server
comes back when the agent runs `leaf server start`.

### Nudging a session with no watcher

A nudge is a message to a session that nothing is watching (`wake.ts`). To a Claude Code
background job whose process has exited, it is a `claude --bg --resume`. To a terminal's
conversation that no process has open, it is a `claude -p --resume`, which runs one turn
and ends, and which `claude -c` and `claude --resume` in a terminal then show. The
conversation keeps its model. Leaf starts it in the conversation's own folder (`folder`
in the session's record), the only one Claude Code finds it from, and in the permission
mode its transcript last had. Where that folder has gone, Leaf starts nothing and the
page reads the session as `away`. Nobody is there to approve anything, so Leaf allows the
commands that a comment may have Claude run (`harnesses/skill-tools.ts`), and asks the agent to say on the page what was refused.

One process owns a conversation's turn. While a printed run is at its turn, the hooks of
a terminal that opens the conversation do nothing, so it takes none of the run's
deliveries and the page's comments reach it once the run has ended. Its start hook only
tells Claude that the comment is being answered. A run stands aside
in the same way for a terminal at its turn, and takes up nothing once the user has ended
the conversation (`standsAside` in `harnesses/claude-code.ts`).

Once no process has the conversation open, the page's server settles what the last one
left (`wakeInterrupted` in `wake.ts`). It wakes the session for what has come since.
Where the turn ended on a request that failed, as when the user is signed out or at a
usage limit, it answers each update that turn took with what Claude Code said
(`failAnswer`), which hands the update back to the user. Once as many runs
as `MAX_WAKE_ATTEMPTS` have ended without taking an update, it starts no more and the
page reads the session as `away`.

Leaf sends a nudge only once something saw the session's turn end, since a
turn it merely stopped believing in may be in the middle of a long step. It sends one
when input arrives that nothing else will carry, when an interrupt or the session's end
leaves input behind, or, on a harness with no watch whose Stop hook closes the turn,
when a turn ends with something still owed. What a Claude Code turn took and left
unanswered as it was cut short or its session ended waits for the user's next prompt,
since they may have stopped it on purpose: Claude Code ends the same way for a closed
window as for a dropped SSH connection. Until then the page says that it stopped, and
that a comment starts it again. A session that goes on with nobody at its
prompt is woken for that too: a background job whose process ended, and the background
session that an ended one's conversation moved to. A terminal the user closed is
reopened only for something they did that its agent never had, so not for an error in
the page. Leaf sends one nudge for each ending of a turn, across all the session's
pages. A wake that opened no turn of Leaf's, as where its hooks fail, isn't used up:
once the harness says the session has gone idle again, input that has had no wake of its
own may wake it, on any of its pages. A nudge that fails after it was sent is retried
with a growing delay and then given up, as is one whose command couldn't start. Until
one opens a turn, the page reads the session as `away`, so it tells the user to ask in
the agent.

Antigravity and T3 Code depend on nudges. Claude Code needs one where its watch failed or
timed out, after a resume or a clear until the first prompt starts a watch, and where the
user interrupted the turn in which the session claimed its first page, since the watch
that started with that turn found no page and exited. The adapter and the host open turns
themselves and take none.

## Lifetime

### One process for each session

The servers of a session's pages run in one process (`pages/session-process.ts`), since
Leaf's own code is most of what a process holds. It also runs Claude Code's and Pi's
pages follower and watch between turns. The harness starts a small program for each of
those (`hooks/scripts/session-client.ts`), which holds a request open on the process and
passes on what it prints. Ending that program ends the follower or watch, and leaves the
pages served.

There is one such process for each session and copy of Leaf, and it holds the session's
`process.<copy>` lease, which gives its address. A page goes to the process of the
session that holds it as its server starts. Where another session comes to hold it, as
after a claim or `/clear`, that session's next prompt moves it ("Which Leaf runs a
session"). A page that no session holds has a process of its own, as do `leaf server run`
and a page served from a checkout with uncommitted changes, which then runs the code as it
is when its server starts. Codex's adapter runs apart, since it starts the servers again
when their process dies.

The process ends once it serves no page and runs no follower or watch. Where it dies, the
pages it served go down together. The program that stands for the follower or the watch
starts it again, and it then revives each page. One page's server can stop, fail to start
or move without the others.

### A page's server

`service.json` records whether a page should be served and for how long. `leaf server
start --lifetime` changes how long without restarting a running server
(`../../skills/leaf/references/serving-pages.md`, "Page lifetime"). A `session` server
retires within about ten seconds of no live session holding its page, and a `persistent`
one runs until `leaf server stop`. Where a live session holds the page and no process has it
open (`sessionOpen`), as while Antigravity or a Claude Code terminal is closed,
the server stays up while a tab has the page open, and for an hour after. A claim coming
or going never changes the record, so a session that takes the page after its server
retired can revive it. Only a stop makes the record say to stay down. One server
replacing another leaves it saying to serve the page throughout, so a replacement cut
short at any point leaves what a server's death does. The record names the server that
has the page, and a server that finds itself no longer named there exits.

If a server dies while `service.json` still says to serve the page, the session's
watcher revives it, whether that is a background watch, the Codex adapter or a
`leaf wait`, and does so however often it dies. The longer a page has been down, the
longer the watcher waits before it tries again, up to half a minute. A background watch
and the adapter go on trying where a revival is refused, as while another process has
the port, and the page's observations and the next prompt say why it was. A page is
**lost** if it was never served or, to a `leaf wait`, if its revival is refused, so that
the agent hears of it. A `leaf wait` that names one page ends when that page is lost.
One that covers all the session's pages ends once none of them is left to watch, as does
a watch between turns, which wakes nobody. A page that watch can't read isn't lost,
since it may be readable again while the agent is idle. Nor is a stopped server:
stopping is the agent's choice, so a wait goes on watching the page.

### Which Leaf runs a session

Several copies of Leaf can run on one machine and share its state. A session's hooks,
watch and bare `leaf` commands run the copy its harness loaded. In Claude Code the hooks
module puts that copy's `bin/` first on the session's `PATH`, ahead of the `bin/` of any
other copy that the session inherited. A checkout's `bin/leaf` runs that checkout, still
for the session its environment names.

**How a new version of Leaf arrives.** Claude Code installs it at a new path and moves a
running session to it at `/reload-plugins`, or when a new process of the session starts.
The build that the new copy's first command starts in the background ends by deleting
replaced copies, and keeps any that a Claude Code process holds or a process runs from
(`../platform/build.ts`).
Codex, Pi and Antigravity replace their one copy in place, so the next hook runs it.

The session's process and the Codex adapter outlive the hooks that start them. Neither
checks for an update or starts its own successor: each loads its whole copy as it starts
(`storage/loaded-copy.ts`) and goes on running it. The session's process takes no new page,
follower or watch once its copy has changed on disk, so whoever asks starts the next one,
and the old process ends with its last page. So between an update and the session's next
prompt, the page still serves, still takes input and still wakes the session, all under
the old copy. That prompt's hook runs the new one and has the session's servers and
adapter replaced by the new copy's while the turn runs (`reconnect.ts`), as does the
first hook of any kind to run a copy at another path. Where an update has Codex ask the
user to trust the plugin's hooks again, no hook runs until they do, so the move waits for
the prompt after that.

That prompt also moves a page that another session's process serves, under the same copy of
Leaf, to the process of the session that holds it.

A new server usually reloads the page's open tabs, and the prompt is often a message the
user has just sent from one of them. So a move leaves the server of a page that a tab is
showing (`viewer.lock`, [page-storage.md](../storage/page-storage.md)) until a prompt
finds it out of sight. Copies at one protocol share the page meanwhile. A turn's end
doesn't try again, since that is when the user comes back to read; it moves servers only
as the first hook from a new path. A move also leaves alone a server that some other git
checkout started, and a developer preview's. The server keeps its address. A page the
new copy can't serve stays with the server it has, and the prompt says why. A page no
session holds stays on the Leaf that serves it until `leaf server start` or a session
claims it.

Claude Code's sandbox bridge (`bridge.ts`) serves every session on the machine, and runs
each command with the copy that sent it, so an update needn't move it. Where a hook's
copy can't read the running bridge's address, the hook starts another, which takes over
new commands while the last one finishes those it has.

**Whose page it is to change.** While a session holding a page is open, only it serves
the page or changes its layer record, whether the page's server is up or down
(`refuseHeld`). Another session claims the page first. One whose terminal the user
closed holds its page only for the user's input, so any session may run `leaf page init`
on the page or serve it, and another session's `leaf server start` takes the page.
Whether the session that a claim names still holds the page is read from that session's
own record, by the same rule for every harness.

**When the page protocol moved.** A page at an older protocol is renewed by the first
hook or writing command of the session that holds it (`../source/layer-registry.md`,
"Page protocol"). Until then its input waits, though a watch or adapter of the old copy
still wakes the session for it.

**When a command's protocol is later than the hooks'.** Hooks hand over nothing the user
writes on a page at a later protocol than their own. So each hook records the root of
the copy it runs, and a copy at another root and a later protocol, such as a checkout's
or a newer installed one run by its path, neither renews a page the session holds nor
takes one for it. The refusal comes before the page changes, and names the launcher of
the copy the hooks run (`refusePastHooks`). Copies at one protocol share pages freely,
any copy may change or serve a page no session holds, and a developer preview is exempt.
Nothing is refused in a session whose hooks have recorded no root, as Antigravity's
record none before its first claim.

**When a copy is broken.** In Claude Code, the first Leaf hook to fail pauses the
others, so that a broken launcher is reported once. Each prompt still tries its own
hook, and one that succeeds ends the pause, as do `/reload-plugins` and a `leaf` command
that runs on a page, such as the first after the agent installs Bun. A failure of the
follower, the process that lists the session's pages above the prompt, does the same
(`hooks/claude-code.ts`). A page this Leaf can't read, for its log or for a package that
broke, pauses nothing: the hooks and watch skip it, and the prompt hook names it to the
agent. An unreadable page folder (`PermissionDenied`) is skipped per claim when listing
a session's pages so it never blocks or hides the session's other pages. A `leaf wait`
given that page, or left with no other, refuses with its repair.

### A session's files

Everything a session keeps in the state home's `sessions/` carries its key, so its end
can remove all of its files along with its `claims/<session-key>/` link directory. It
leaves a file that some process holds a lock on, and a directory inside `sessions/`,
which is its owner's to remove. While a claim on a page that still exists names the
session, its files stay, because the page shows that session's last turn. Only what
described its last process goes. A session that never used Leaf leaves no file. A page
server also removes, as it starts, the files of sessions that no claim names and that
have ended or whose owner died without a SessionEnd, along with per-PID Antigravity
endpoint records whose process has exited.

### Starting a server

`leaf server start` first checks that no other live session holds the page and that its
layer record is readable, publishes the session's claim and starts its delivery adapter
(such as Codex's, checking that `codex queue` works before taking a claim), and then
starts or reuses the server. A start refused for a foreign claim, an unreadable layer or
missing Codex delivery takes the page from nobody; a bind refusal on an unheld page
leaves this session's claim standing. The new server loads its Leaf, judges the page and
opens any new port before writing `service.json` to replace an earlier server, so a
refusal of those leaves the page with the server it has, and the page is down only while
one stops and the other takes over. On a same-port restart, `service.json` keeps its
previous `enabled` and address fields until the new server binds, so a refused start
never resurrects a stopped page or persists an unbindable `--host`.

Short `service.json` compare-and-write steps serialize on the page directory lock
(`{ directory: true }`), never held across binds or `server.lock` waits. Each start
claims its turn with a `starting-<id>` marker, acquires `server.lock`, binds if needed,
and publishes only if its marker still stands. A revival carries the server id it read
(`replaces`), so it yields to any explicit start or stop that changed `service.json` in
between; an explicit start superseded by a concurrent start waits for the winner to
publish and returns its URL, while one superseded by a stop is refused. A start left at a
caller deadline can still finish coming up at the address it was given; a `session` one
then retires unless a session holds the page. A persistent serve, or one from a bare
shell, claims nothing and sets up no delivery.

On Codex, `ensureAdapter` starts the detached adapter when no live `.wait` lease for
this Leaf is held (running `codex queue --help` in the foreground only when taking a
claim; reconnect lets the detached adapter check it). Because the claim is published
first, the adapter retires as soon as no live claims remain, rechecking once after
releasing `.wait` so a concurrent start cannot miss a retiring adapter.

Long-lived process leases (`server.lock`, `viewer.lock`, `.wait`, `waiter.lock`, `.fork-lane`,
`.process.<copy>`, `bridge/<key>.lease`) stay outside the short data locks below: a server
or adapter holds its own lease while running page transactions, and nothing acquires a
process lease while holding a data lock. Short data locks are taken in this order, and
nothing is taken under the leaves:

1. the log's lock (`events.jsonl`), which page transactions (`records/transaction.ts`),
   re-init, claim publish/drop, file-binding grants, and connection grants hold;
2. either the session lock (`sessions/<key>.delivery.lock`), taken only by `Sessions`
   methods to serialize writes to a session's lifecycle and state records, or the page
   directory lock (`{ directory: true }`), taken for short `service.json`
   compare-and-write steps and for fresh initialization before `events.jsonl` exists.

Page claims are written and removed atomically without a global claims lock. A start of a
session's process takes `.process.<copy>.lock` while it reads who holds the lease and
takes it, and no other lock under it.

Cross-process lifecycle waits use finite budgets rather than waiting indefinitely:
stopping or replacing a server waits up to 10 s (`SERVER_STOP_TIMEOUT`) for
`server.lock` and refuses with the lock path and an `lsof` hint; detached child startup
answer waits default to 30 s (`LIFECYCLE_WAIT_TIMEOUT`, or a shorter caller deadline). The
program that stands for a follower or watch holds nobody up, so it waits until the
session's process answers or ends.
