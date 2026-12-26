# Session lifetime, pickup, and work in hand

How Leaf decides which session holds a page, whether that session is at work on it, and
how the user's input reaches the session's next turn. Each mechanism belongs to a
module, named here, whose header says how it works. This file says what the others may
rely on.

## Page activity

### Sessions, turns and claims

One lifecycle record per session (`sessions.SESSION`) holds its **owner**, its current
**generation** and its latest **turn**. A claim names a generation. A prompt or a claim
after the session ended starts a new one, a resume can take up the one it left, and a
session that another's conversation is moved to starts with its pages
("Serving again"). The owner is what keeps the session alive: a process, or something
that outlives one, such as a background job's record or a desktop chat
(`harness.owner_lives`). When a harness process exits, or says it has ended a session it
owned, that session ends. `leaf session end` ends a session whatever its owner. It is
for one stopped in its harness in a way Leaf can't see, such as a background job that
`claude stop` stopped while its record still stands. A session whose owner outlives the
process only has its turn closed, and it goes on holding its pages
(`sessions.end_harness_instance`). Codex's word that a session ended can reach Leaf
seconds late, after the user has resumed that session, so it ends nothing once a later
turn has opened. In a session whose host starts the turns through Codex's App Server,
only the host closes a turn.

A turn is opened by a prompt, by a host that starts turns through Codex's App Server, or
by what Leaf reads in Codex's transcript, and takes the harness's own id for it where
there is one. The agent's acknowledgement of a delivery opens one too, since it proves
the agent is running even if its prompt hook failed, but not where the harness names its
own turns. The Stop hook or the host closes a turn. A turn id that has closed never
reopens. A command acts in its session's turn whoever ran it, a subagent included. Ask
`sessions.session_live`, `turn_open` and `turn_closed` about the record rather than
reading its stamps. Whether a turn is running now is `activity.claimant_turn`'s to say,
since an interrupted turn can still read open.

A page has at most one **claim** (`claims.CLAIM`), which names the session and
generation that receive its input. `leaf server start` from an agent harness,
`leaf page claim`, the prompt hook and the start hook of a session that a conversation
was moved to publish one. It stops counting when the page is
closed or released, another session claims the page, or its generation or owner ends.
Ending a generation is one write to the session's record, so it ends every claim the
session holds without touching a page. A page with a persistent server is often held by
nobody, and its input then waits until a session claims it.

`service.claim_is_active` says whether a claim may take new input. Recording that the
session took or answered some input needs less: the claim must name the session, and the
session must not have ended (`service.claim_names_session`). The claim may be of an
earlier generation, because a session that restarts takes its pages back one at a time.

### Activity

`records/activity.py` is the one reading of the agent's side of a page. `/api/state`,
`leaf page state`, the hooks and `leaf page close` take its answer, and the browser
paints it without deciding again. It weighs the agent's own word against evidence:

- **The agent's word**: a `start` event says it has an item in hand, and a `handover`
  that it has put everything down ("Workflows and tasks").
- **The turn's stamps.** An open turn is believed for 15 minutes after its last prompt,
  handover or start of the session's own, since an interrupt runs no hook to close it.
  Past that, Leaf reads the turn as not running but doesn't say it ended.
- **The harness's own record**, read live (`Harness.live_turn`; a Codex terminal's
  dialog is what the task's adapter last heard, `codex_dialog.py`), which adds what no hook
  sees: an interrupt, a dialog open in the agent's terminal, and a session still busy
  after its turn closed. No harness says which input a step was for, so its word that
  the session is busy counts for the page and never for a message. An interrupt or a
  dialog does reach messages: an unanswered update that the interrupted turn took in and
  hadn't started reads `stopped`, and work the turn has in hand reads as waiting on the
  dialog, as does each update the agent hasn't started, since nothing reaches the agent
  before the user answers.
- **Leases.** A kernel lock proves that a server, a watch or an adapter is running. Its
  file, or a record naming it, proves nothing (`leases.py`). A watch counts only where
  the Leaf running it speaks this page protocol, since another can't read the page.
- **Pickups** prove how far a delivery got, and never that work began.

The page reads `running`, `stalled`, `waiting` or `idle`. Beside that, `presence` says
whether anyone would take input (`here`, `away` between turns, or `gone` when no session
holds the page), and `intervention` names what only the user can do: answer a dialog in
the agent's terminal (`terminal`), prompt an idle session (`nudge`), or ask a session to
claim the page (`reclaim`). The module's header defines each. Another page learns this
page's activity only from the listing that this page's own server publishes
(`page_listing_publisher.py`).

### Workflows and tasks

An update is one input the user hands over, such as a message or an answer on a widget.
Each has a **workflow**, which says how far its delivery has got, and may open a
**task**, which says who must act on it next (`records/workflows.py`). The agent also
opens tasks of its own (`records/tasks.py`). A task stays owed across turns and session
endings. An answer settles one that an update opened, and a terminal `task_status` ends
one of the agent's own.

A `start` is the agent's word that it has an item in hand. It ends when:

- the item is answered or ended, or a `task_status` moves it;
- a `handover` follows it, or a newer start on the item replaces it;
- the generation of the session that wrote it ends. Neither a later generation under the
  same session id nor a resume that takes this one up again revives it;
- another session takes the page. The start counts again if the session that wrote it
  takes the page back in the same generation. A session that publishes its claim again
  takes nothing, so other sessions' starts stand.

The end of a turn doesn't end a start, and neither does a harness's report that
background work finished: such a report doesn't say which item the work was for, and
some never arrive (`skills/leaf/SOUL.md`, "Let the agent decide"). A start that a
session other than the one holding the page writes while it is held counts only for 15
minutes, unless a newer start on the item renews it, since nothing tells the page what
became of that session.

So that a forgotten start doesn't show as "On it" for ever, each prompt lists the items
the agent has marked running, with their ages.

`leaf page close` refuses while the page holds input nobody acknowledged, an update
still owed an answer (even one the agent has in hand), or an open task of the agent's
own, because closing settles none of them.

An update with no pickup after 2 minutes is `undelivered`. One whose turn was seen to
end without an answer is `stopped`, and one Leaf merely lost sight of is `quiet`. These
are the agent's to recover from. Only a harness's failure answer (`thread.fail_answer`)
hands an update back to the user.

## Watchers

While a turn runs, the harness's hooks hand new input into it between its steps, on
Claude Code and Codex at the next tool boundary (`commands/hook_transport.py`). Between
turns, something has to notice the input and open a turn for it. A session has at most
one watcher, which covers all its pages and runs apart from their servers. Whatever
carries the input hands over the same delivery
(`../../skills/leaf/references/conversation-loop.md`, "Delivered event batches"),
holding what `delivery.deliverable` says the session may take. That includes updates
that the session holding the page before took and left unanswered.

- **Claude Code**: a background hook (`hooks/scripts/background-watch.ts`) that each
  prompt and each Stop starts, which wakes the session by exiting 2. A watch started by
  a prompt waits while that prompt's turn runs. If the user interrupts the turn, the
  watch wakes the session for the input the turn left. It is a hook because Claude Code
  stops a background command after two hours and a hook only at its own `timeout`. A
  plain `claude --print` run has no watch.
- **Pi**: the same watch, which Leaf's extension (`hooks/pi.ts`) starts as the session
  starts and, in place of the last, as each run settles.
- **Antigravity**: no watch. As the page's server admits the input, it sends an idle
  conversation a message (`agentapi send-message`), and the `PreInvocation` hook hands
  over the input before the turn's first model step.
- **Codex**: the adapter (`codex_run.py`), a detached process, one for each Codex
  session. It queues a pointer to the delivery as the session's next message. It lasts as
  long as the session holds a page, whatever the pages' status, because Codex's desktop
  app unloads an idle chat without ending it.
- **A host that drives App Server**, as the website's container does, starts each turn
  itself (`worker/leaf_website`).
- **`leaf wait`**, run by the model on any harness. It prints each delivery, and
  `leaf delivery ack` confirms it.

The claim records the harness by name. Code turns the name back into a `Harness` object
(`harness.claim_harness`) and asks the object how the harness behaves, rather than
comparing names.

### The hook

Each harness registers its own hooks: `hooks/claude-code.ts` with `hooks/hooks.json`,
`hooks/codex.json`, `hooks/pi.ts`, and `hooks.json` for Antigravity. The registration
names the harness and the payload names the session, because a hook may inherit the
environment of another harness, as when one was started from inside the other.
`commands/hooks.py` owns what a hook does before it reads a page, and
`commands/hook_transport.py` what it adds to a turn.

**Claude Code's module hands the input over** (`hooks/claude-code.ts`), through events
Claude Code raises for every user's plugins. Its Stop only closes the turn, since none
of those events continues one: the watch opens the next turn for what waits. Where the
module paused after a failure, or Claude Code never loaded it, nothing hands input over.
Then no watch runs, and the page's server wakes the idle session for input ("Nudging a
session with no watcher") with a message that names `leaf wait`, which hands it over. A
pause shows in the terminal, in the band above the prompt.

**When Stop keeps a turn going.** Elsewhere it does so for a page whose layer
record could not be renewed, or whose source fails the checks once it was
(`layer-registry.md`). It also does so for a page whose next input nothing would carry
(`Harness.watcher_live`), such as a Codex session's with no adapter, unless that page is
a developer preview (`service.is_preview`) with no input waiting. Where no watch follows
the turn, it does so as well for new input that needs an answer, for each unanswered
update that the agent doesn't have in hand, and for each of the agent's own tasks that
is waiting or stalled. Once Stop has kept a turn going, it does so again in that turn
only for new input that needs an answer. Where a watch does follow, the turn ends on the
answer it wrote, and the watch opens another turn for what it left. Claude Code's focus
view shows only a turn's last message, so continuing would put a remark about
bookkeeping in the answer's place.

**A reminder comes once.** It names the item and what the agent can do about it, and
isn't given again until the item moves: a new delivery of it, a change of its status, or
a start on it where none stood (`delivery.reminded`). Whatever gives a reminder records
it as a pickup, and Stop, the watch and a nudge all read that one record, so they can't
wake the session one after another for the same thing. An unanswered update is the one
item that Stop raises again: where no watch follows, the first Stop of every turn names
it until the agent starts on it or answers.

**Pickup and acknowledgement are separate.** A pickup says a turn was handed the input.
An `ack` says the agent's side has it, and only then does the page's acknowledgement
cursor move past it. Pi and Antigravity have the context once the hook returns, so the
hook records both. Claude Code and Codex can still drop a hook's output when the user
interrupts, so their ack waits until the session's transcript shows the input, and input
that never appears there becomes deliverable again. A hook that can't show the model a
whole delivery hands over a pointer, and reading it with `leaf delivery read`
acknowledges it (`agents/delivery.py`).

**Lines for the agent's next step.** What Leaf did on the agent's behalf, and what a
command noted, waits in the session's queue for its next prompt or tool boundary, or on
Pi for its next input (`agents/agent_queue.py`). A line never wakes an idle session.

### Serving again

A session that is resumed finds its pages' servers retired and its claims naming an
owner that has gone. Resuming it is enough to bring the pages back. On Claude Code the
start hook, which runs beside the session and holds up nothing, takes up the generation
the session left, now owned by the new process, and starts the server of each page the
session still means to serve (`reconnect.py` says which those are). It publishes no
claim, since the session's own claims count again, and opens no turn, so the page reads
as held by a session between turns. The page's server then wakes the session for input
that never reached it ("Nudging a session with no watcher"). The server retires when that
process ends.

A harness can also move a conversation to a session with a new id, ending the one it was
in, as Claude Code does when the user exits to the background. The new session's start
hook takes every page the earlier one held (`reconnect.take_moved`), then serves them as
a resume does. It goes by the harness's own record that the conversation was moved
(`Harness.moved_from`), and ends the earlier session by that word where its SessionEnd
hasn't reached Leaf yet, so the two can come in either order. A copy, such as a fork of
a session that goes on running, has no such record and takes nothing. The agent hears of
a page the hook couldn't take.

Before it opens the turn, the prompt hook takes back and serves each such page that
isn't up, as where no start hook ran or a start was refused. The agent hears only of a
page whose start was refused then. A start still under way when the hook must end goes
on without it. Codex runs its start hook only once the first input arrives, Antigravity
has none, and Pi's extension runs only the watch as a session starts, so on those the
prompt alone brings a page back.

### Nudging a session with no watcher

A nudge is a message to a session that nothing is watching (`agents/wake.py`). Leaf
sends one only once something saw the session's turn end, since a turn it merely stopped
believing in may be in the middle of a long step. It sends one when input arrives that
nothing else will carry, when an interrupt, which runs no hook, or the session's end
leaves input behind, or, on a harness with no watch, when a turn ends with something
still owed. What a Claude Code turn took and left unanswered as it was interrupted or its
session ended waits for the user's next prompt, since they may have stopped it on
purpose. Where the session's end moved its conversation to the background, the new
session is woken for that too, since the user left it there to go on. Leaf sends one
nudge for each ending of a turn, across all the session's pages.
A wake that opened no turn of Leaf's, as where its hooks fail, isn't used up: once the
harness says the session has gone idle again, input that has had no wake of its own may
wake it, on any of its pages. A nudge that fails after it was sent is retried with a
growing delay and then given up.

Antigravity depends on nudges. Claude Code needs one where its watch failed or timed
out, and after a resume, until the first prompt starts a watch. It also needs one where
the user interrupted the turn in which the session claimed its first page: the watch that
started with that turn found no page and exited, and an interrupt runs no Stop hook to
start another. The adapter and the host open turns themselves and take none.

## Lifetime

`service.json` records whether a page should be served and for how long, decided when it
is first served (`../../skills/leaf/references/serving-pages.md`, "Page lifetime"). A
`session` server retires a second or two after no live session holds its page, and a
`persistent` one runs until `leaf server stop`. A claim coming or going never changes
the record, so a session that takes the page after its server retired can revive it.
Only a stop makes the record say to stay down. One server replacing another leaves it
saying to serve the page throughout, so a replacement cut short at any point leaves what
a server's death does. The record names the server that has the page, and a server that
finds itself no longer named there exits.

If a server dies while `service.json` still says to serve the page, the session's
watcher revives it, whether that is a background watch, the Codex adapter or a
`leaf wait`, and does so however often it dies. The longer a page has been down, the
longer the watcher waits before it tries again, up to half a minute. A background watch
and the adapter go on trying where a revival is refused, as while another process has
the port, and the page's observations and the next prompt say why it was. A page is
**lost** if it was never served or, to a `leaf wait`, if its revival is refused, so that
the agent hears of it. A `leaf wait` that names one page ends when that page is lost.
One that covers all the session's pages ends once none of them is left to watch, as does
a watch between turns, which wakes nobody. A stopped server isn't lost: stopping is the
agent's choice, so a wait goes on watching the page.

A session that ends has neither finished its work nor stopped its pages, so its tasks
and its services stay as they were.

### Which Leaf runs a session

Several copies of Leaf can run on one machine and share its state. A session's hooks,
watch and bare `leaf` commands run the copy its harness loaded. A checkout's `bin/leaf`
runs that checkout, still for the session its environment names.

**How a new version of Leaf arrives.** Claude Code installs it at a new path and moves a
running session to it at `/reload-plugins`, or when a new process of the session starts.
Codex, Pi and Antigravity replace their one copy in place, so the next hook runs it.

A page server, the Codex adapter and Pi's watch outlive the hooks that start them. None
checks for an update or starts its own successor: each loads its whole copy as it starts
(`loaded_copy.load_copy`) and goes on running it, as does Pi's pages follower until the
page protocol moves. So between an update and the session's next prompt, the page still
serves, still takes input and still wakes the session, all under the old copy. That
prompt's hook runs the new one and has the session's servers and adapter replaced by the
new copy's while the turn runs (`reconnect`), as does the first hook of any kind to run
a copy at another path. Where an update has Codex ask the user to trust the plugin's
hooks again, no hook runs until they do, so the move waits for the prompt after that. A
move leaves alone a server that some other git checkout started, and a developer
preview's. The server keeps its address. A page the new copy can't serve stays with the
server it has, and the prompt says why. A page no session holds stays on the Leaf that
serves it until `leaf server start` or a session claims it.

**Whose page it is to change.** Only the session holding a page serves it or changes its
layer record, whether its server is up or down (`service.refuse_held`). Another session
claims the page first. Whether the session that a claim names still holds the page is
read from that session's own record, by the same rule for every harness.

**When the page protocol moved.** A page at an older protocol is renewed by the first
hook or writing command of the session that holds it (`layer-registry.md`, "Page
protocol"). Until then its input waits, though a watch or adapter of the old copy still
wakes the session for it.

**When a command's protocol is later than the hooks'.** Hooks hand over nothing the user
writes on a page at a later protocol than their own. So each hook records the root of
the copy it runs (`sessions.record_hook_seen`), and a copy at another root and a later
protocol, such as a checkout's or a newer installed one run by its path, neither renews
a page the session holds nor takes one for it. The refusal comes before the page
changes, and names the launcher of the copy the hooks run (`service.refuse_past_hooks`).
Copies at one protocol share pages freely, any copy may change or serve a page no
session holds, and a developer preview is exempt. Nothing is refused in a session whose
hooks have recorded no root, as Antigravity's record none before its first claim, or
whose hooks' record is at another shape.

**When a record's shape moved.** A copy of Leaf reads lifecycle and claim records only
at the shapes it writes (`layer-registry.md`, "Page protocol"). It treats a page as held
while a claim of another shape stands. Where it can read the claim, it still treats the
page as held if the claim's session has a lifecycle record of another shape and no
record of this Leaf's shape for the claim's generation (`service.page_holder`). So
installing a new version of Leaf never frees a page by accident:

- After a change to the lifecycle's shape, the session's next prompt starts a generation
  and serves its pages again.
- After a change to the claim's shape, the session's next prompt, such as the one its
  older copy's watch wakes it with, takes its pages back and serves them again
  (`reconnect.to_serve`). The session's own links to its pages say which it holds
  (`claims.pages_at_another_shape`). It takes back no page that another session claimed
  since. Where the links leave the holder in doubt, or the page's service record changed
  shape too, the page's input waits for a `leaf page claim`.
- A session that ended under the older Leaf left that Leaf's records standing, so its
  pages stay held until an agent's session takes each over.

**When a copy is broken.** In Claude Code, the first Leaf hook to fail pauses the
others, so that a broken launcher is reported once. Each prompt still tries its own
hook, and one that succeeds ends the pause, as do `/reload-plugins` and a `leaf` command
that runs on a page, such as the first after the agent installs Bun. A failure of the
follower, the process that lists the session's pages above the prompt, does the same
(`hooks/claude-code.ts`). A page this Leaf can't read, for its log or for a package that
broke, pauses nothing: the hooks and watch skip it, and the prompt hook names it to the
agent (`refusals.PageUnreadable`). A `leaf wait` given that page, or left with no other,
refuses with its repair.

### A session's files

Everything a session keeps in the state home's `sessions/` carries its key
(`state.session_file`), so its end can remove its files at every shape
(`sessions.end_session`). It leaves a file that some process holds a lock on, and a
directory, which is its owner's to remove. While a
claim on a page that still exists names the session, its files stay, because the page
shows that session's last turn. Only what its hooks observed
(`sessions.SESSION_RUNTIME`) goes. A session that never used Leaf leaves no file. A page
server also removes, as it starts, the files of sessions that no claim names and that
have ended or whose owner died without a SessionEnd (`service.retire_dead_sessions`).

### Starting a server

`leaf server start` first sets up what carries input to the session, such as Codex's
adapter, then starts the server, and publishes the claim last. So a start that is
refused or cancelled takes the page from nobody. The new server loads its Leaf, judges
the page and opens any new port before it ends the one it replaces, so a refusal of
those leaves the page with the server it has, and the page is down only while one stops and
the other takes over. A start cancelled or left at a deadline can still bring its server
up at the address it was given; a `session` one then retires unless a session holds the
page. A persistent serve, or one from a bare shell, claims nothing and sets up no delivery.
Every claim publication has an id of its own (`acquisition`), and a rollback compares
those ids rather than times or lifecycle fields.

Preparing a harness's delivery comes before every lock below, except that the prompt
hook, which takes back pages already its session's, claims them first. On Codex it takes the
adapter's start lock (`codex_adapter.preparing_adapter`) and keeps it until the claim is
published, so that the adapter doesn't retire because the session owns no page yet. The
adapter can take a page's serving lock while it holds its start lock, so taking the two
the other way round can deadlock.

Then locks are taken in this order, and nothing is taken under the last:

1. the page's serving lock (`leases.serving_locked`). Whatever changes the page's server
   or the session holding the page takes it before reading the state it decides from,
   and keeps it until the change is complete, so a second change starts from what the
   first left. The process it starts holds the lock too, until it is serving or has
   exited, so a start whose starter was killed or left at its deadline is still the
   only change under way;
2. the page lock (`leases.page_locked`), for `page init` and for a command that checks
   the page and then appends to its log, which holds the lock across both;
3. the log's lock, which a `transaction.PageTransaction` holds;
4. the session lock, for a claim's publication, which does no other work with a harness
   or a network there;
5. the claims lock (`claims.claims_lock`).

A page's own server never waits for the serving lock to exit, since a change holding it
waits for that server. One that finds nobody holding its page retires only where it gets
the lock at once. A hook that needs the serving lock
waits no longer than its own deadline allows.
