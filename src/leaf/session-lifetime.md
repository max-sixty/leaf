# Session lifetime, pickup, and work in hand

This file says how Leaf decides who holds a page, what the agent is doing on it, and
how the user's input reaches the agent's turn. "Page activity" is the server's one
reading of the agent's work. "Watchers" is how each harness carries input into a turn,
and what the hooks hold a turn over. "Lifetime" is how serving, claims and services
begin and end. Each section names the modules whose headers own the detail; Codex's
delivery records belong to `codex.py`, `codex_adapter.py` and `codex_state.py`, and
the website's App Server client to `worker/leaf_website`.

## Page activity

`activity` (`activity.py`) is the one fold of the agent's current state on a page. It
reads the agent's declarations, the log's `handover` and `start` events, against
stronger evidence: claim and turn identity, watcher leases, pickup events and
unsettled updates. `/api/state`, agent-facing page state, the hooks and
`leaf page close` all read this fold. The browser paints it and asks for another
reading at its next deadline; it never folds the evidence itself. Another page reads
it only from the listing the page's server publishes (`page_listing_publisher.py`),
beside that server's lease.

The table lists each fact the fold reads, and when it stops being believed.

| Fact                                                               | Where                                                                                           | Writer                                                                                                                                                                                                                                                                | Stops being believed                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| page handover                                                      | the newest `handover` event (`activity.handover`)                                               | `leaf wait` when a session enters wait on held pages; the website harness as it ends a turn                                                                                                                                                                           | the next declaration                                                                                                                                                                                                                                                                                                              |
| the item in hand: a task, its line, the turn that wrote it         | a `start` event, or an ephemeral reply's start (`tasks.start_reading`)                          | `leaf task status <page> <id> running`, `leaf task create --status running`, `leaf thread reply --task … --running`, or `leaf thread reply --ephemeral` on an update's task                                                                                           | the item ending; a `task_status` (`leaf task status ... waiting\|later\|on_hold\|done\|failed\|dropped`); a later `handover` event; as a belief, when the session's generation that wrote it ends (`activity.start_holds`), or for another session's start, a quarter of an hour without renewal                                  |
| turn id, `turn_opened`, `turn_closed`, `began`                     | the session lifecycle record (`sessions.py`)                                                    | a prompt, an App Server client, Codex's transcript (`codex_transcript.py`) or an explicit reader acknowledgement opens or renews the turn, under the harness's id where it names one; the Stop hook or an App Server client closes it; a new generation dates `began` | the next opening of another id; a closed id never reopens                                                                                                                                                                                                                                                                         |
| the harness's word on the session, dated                           | the harness's own record, read live (`Harness.live_turn`)                                       | the harness                                                                                                                                                                                                                                                           | read live; absent where the harness publishes nothing                                                                                                                                                                                                                                                                             |
| wake delivery state for the current turn incarnation               | `wake` in the claim (`ending`, `state`, `attempts`, `retry_at`)                                 | `PageTransaction.update_wake` via `wake.mark_nudged` and `wake.mark_failed`                                                                                                                                                                                           | a later turn opening/close changes `ending`; failed wakes back off on `detached.retry_delay` to terminal `failed` (`wake.py`)                                                                                                                                                                                                     |
| wait lease                                                         | `waiter.lock`, or `sessions/<session>.wait` for a harness session                               | `leaf wait`, or a harness's watch between turns; the kernel lock proves it live, never the file (`leases.py`)                                                                                                                                                         | process exit, a crash included, or a later watch superseding it; and by a Leaf at a later page protocol than the one the file names, which that watch can't read (`leases.wait_is_live`)                                                                                                                                          |
| follower lease                                                     | `sessions/<session>.follower` (`leases.follower_up`)                                            | `completions.watch` (`hooks.cmd_pages` or a test stand-in); the kernel lock proves it live                                                                                                                                                                            | carrier exit, crash, or close (`completions.watch`)                                                                                                                                                                                                                                                                               |
| the harness's hook & runtime observations                          | `sessions/<session>.runtime` (`sessions.SESSION_RUNTIME`)                                       | every Leaf hook (`sessions.record_hook_seen`), `PreToolUse`, `cmd_pages`, tool-boundary checks                                                                                                                                                                        | per-instance fields cleared at SessionEnd while a non-pid owner lives on, keeping `root`; whole file removed when the session ends or is swept                                                                                                                                                                                    |
| acknowledgement cursor                                             | the greatest `through` among `ack` events (`transaction.acknowledged`)                          | `delivery.receive_batch` or `delivery.receive_passed`, called by whatever confirms a delivery reached its consumer                                                                                                                                                    | never; it only advances within its log                                                                                                                                                                                                                                                                                            |
| pickup transition                                                  | a `pickup` event                                                                                | `queued`: Codex's adapter, when Codex accepts a batch it can't observe; `opened`, with session and turn: whatever puts the batch into a turn                                                                                                                          | never; each transition is idempotent                                                                                                                                                                                                                                                                                              |
| page claim: acquisition, session generation, display name, harness | `<state-home>/claims/<page-key>.json`, located from the session's partition (`page-storage.md`) | `server start` from an agent harness, `leaf page claim`, or its prompt hook serving the page again                                                                                                                                                                    | `leaf page close`, `leaf page release`, its generation ending or being replaced, or the session's owner ending: the process, the background job's record, the Claude desktop app's record of that session, the desktop Codex chat's transcript, or the Antigravity conversation being archived or deleted (`harness.owner_lives`) |
| service lifetime                                                   | `service.json`                                                                                  | `server start`: session or persistent                                                                                                                                                                                                                                 | `leaf server stop`; a session server also retires when no live claim holds it                                                                                                                                                                                                                                                     |
| Codex delivery record                                              | `sessions/<session>.deliveries/`                                                                | the adapter, or an embedded App Server harness                                                                                                                                                                                                                        | moves under `history/` once every batch is acked, and goes at the next scan that finds all its pages gone (`codex.py`)                                                                                                                                                                                                            |
| Codex adapter log                                                  | `sessions/<session>.codex.log`                                                                  | the adapter, begun afresh at each adapter start                                                                                                                                                                                                                       | removed when the adapter retires owning no page                                                                                                                                                                                                                                                                                   |
| Antigravity endpoint & sidecar                                     | `sessions/<session>.antigravity` and `antigravity-app.json` (`harnesses/antigravity.py`)        | `AntigravityHarness.record_endpoint` (endpoint) and the desktop app sidecar (`sidecars/leaf/state.mjs`, LS PID), mode 0600                                                                                                                                            | when its language server PID exits                                                                                                                                                                                                                                                                                                |
| Leaf delivery                                                      | `<state-home>/deliveries/<id>.json`                                                             | whatever presents a delivery freezes it first (`delivery.freeze_delivery`)                                                                                                                                                                                            | removed by the sweep each page server runs as it starts, once every page it names is gone                                                                                                                                                                                                                                         |

### Activity

Activity says where the agent's side of the page stands (`activity.py`): `state` is
`running`, `stalled`, `waiting`, or `idle` once no current work is owed (including
pages whose only open own tasks are `later`). A `stalled` reading adds a `reason`
(`stopped`, `quiet`, or `undelivered`), and `intervention` names the operational action
asked of the user (`terminal`, `nudge`, `reclaim`, or `null`), independent of On Me.
Beside it, `presence` says whether anyone is there to take input: `here`, `away`
between turns, or `gone` when no session holds the page. It describes the claimant and
its watcher, not any one message.

Every rule that asks whether the claimant's turn is running reads one answer,
`activity.claimant_turn`, which dates each piece of evidence and lets the newest
decide. Its docstring says how the harness's own record adds what no hook sees: an
interrupt, a dialog open now, and that the session is busy, in its turn or, after
the turn closed, in the background. The fold counts busy as observed work, so a
page reads `running` while its Claude Code turn runs, whatever the agent has started.
Browser-event admission reads the same answer (`presence.claimant_reading`) and
nudges only after an ending something saw, since a turn Leaf merely stopped believing
in may still be running a long step.

The claimant takes input while its wait lease is held or, where its harness's hooks
carry input, while its turn runs (`activity.takes_input`). Admission nudges a
claimant that takes none once its turn was seen to end (`activity.nudge_due`), and
where its harness says that nudge starts a turn (`Harness.input_wakes`), the page
reads it as taking input too. Fresh declared or observed
work makes the page `running`, however far newer input has progressed, and so does a
delivery opened into the running turn before its first start. The status line is the
newest start's among the items still in hand, and the page is `stalled` once those
starts no longer hold: the claimant's when its generation ends, another session's
once it goes quiet. An update's task is stranded when it stalled
with the agent to act: `undelivered` past the pickup grace, or `stopped` by a turn
that ended before answering. Where nobody is `here`, a stranded
update makes the page `stalled`; when the claimant is `away`, `intervention` is `nudge`
and the status asks the user to nudge the session. When no session holds the page
(`presence` is `gone`) and updates remain owed, `intervention` is `reclaim`.

What the harness's own record observes (`working`, or `terminal` for a dialog in the
agent's own terminal) refines the page's work and never a message's, since no harness
binds a step to an input. A current authored declaration keeps the page's sentence and
date; the observation is served beside it as `observed` and `observed_kind`, and
supplies the sentence only where the declaration has none. A dialog in the agent's own
window keeps the page `running` with `intervention: "terminal"`, and keeps whatever
that turn has in hand `running` with `reason: "terminal"`.

### Workflows and tasks

`workflows.py` owns both readings of the updates the user has handed over: each
unsettled update's workflow, the evidence of its delivery, and each update's task,
which says who owes it a move. Its header says when each settles.
`activity` says where each workflow stands, and each record stands where the strongest
workflow serving it does. The served list names each workflow's `thread`, strongest
first (`work_state.served_workflows`).

A workflow waits until a turn has taken it in (`taken_in`), and after, until the agent
starts it. It is `running` while a start stands on it (with reason `terminal` while
that turn waits on the user in the agent's own window), or while a progress message
of the agent's stands after it in its thread, such as the one a line fork posts
(`work_state.lined`). It is `stalled` where evidence shows it has stopped moving:

- `undelivered`: no harness has carried it past the pickup grace.
- `stopped`: the exact turn that took it in was seen to end, by its close or the
  harness's record, with an answer still owed, or the start on it no longer holds
  (`activity.start_holds`). It does not claim an interruption.
- `quiet`: another session's start unrenewed past the working grace, or a pickup
  in another or older turn, or in one nothing has renewed within the working grace.

Browser notices read the current standing and its source, so an old failure is not
news after a later answer, and work gone quiet is not a failed response. These readings
leave recovery with the agent. Only a terminal harness failure hands it to the user,
through the failure answer `thread.fail_answer` writes, which leaves the update
`waiting` with reason `handed_back` and the user as its next actor.

Each consumer selects the tasks it reads. `leaf page close` refuses to close while
`activity.blocking_answers` is non-empty, even over a started update, because
closing the page answers nothing. Work that outlasts a turn runs in background workers
whose results wake a later turn (`skills/leaf/references/conversation-loop.md`,
"Long-running work"), so the Stop hook keeps the turn open only for
`activity.turn_answers`: the blocking answers owed that have no active `start`.

A `start` marks an item as in progress until the agent replaces it with a newer status,
answers the item, or posts a `handover` event (`activity.start_holds`). A turn ending does
not end a `start`, and neither do harness reports about background work, because those
reports don't say which item the work is for and harness events sometimes don't arrive
(`skills/leaf/SOUL.md`, "Let the agent decide"). Ending the session's generation does
end its starts, so a new generation that reuses an ended session's id (`began`) does not
revive earlier starts.

While a `start` is active, the page shows the item as `running`, dated by its `start`.
The task itself stays owed across turns and session endings (`tasks.py`).
Activity counts include only records the agent owes. A `pickup` event never sets a
status, and ending a turn does not settle any input it received.

Two things keep an agent from leaving an item it forgot reading On it. Each prompt
lists the items it has marked running, with how long each has stood, and the running
check asks once, the first time a turn closes on such an item, what carries it past
the turn, or to settle it (`activity.marked_running`). Restating an item already
running doesn't ask again, so the check can't loop (`delivery.reminded`).

### Turns and generations

A turn's stamps and generation belong to the session's one lifecycle record, so no
opening or ending rewrites a claim (`sessions.py`). That module alone reads the stamps
as a phase: no turn yet, open, closed, or ended, which closes the turn too. Every
other reader, of the record or of a claim's view of it, asks `sessions.turn_open`,
`sessions.turn_closed` or `sessions.session_live`, and every opening refuses a turn id the
record holds closed. `sessions.end_harness_instance` says
which generations SessionEnd ends and which, such as a desktop Codex chat's or a
background job's, outlive the harness instance. A command acts in its session's turn
whoever ran it, a subagent the session spawned included (`sessions.acting_turn`).

A page with no live claim and no wait reads `gone`. A page with a persistent service
spends most of its life unheld, and picks up again when a session takes it.

## Watchers

Each session runs one watcher for all its pages, apart from the page servers. The
watcher holds the session's wait lease between turns and brings the pages' input into
the next turn. The claim names the harness, and a reader rebuilds the harness from that
name (`harness.claim_harness`) to ask what proves its watcher live, rather than
comparing the name. A watcher is one of:

- **A hook watch under Claude Code**: a second Stop registration (`--watch`) that
  Claude Code keeps in the background (`asyncRewake`), which wakes the session by
  exiting 2 (`hooks/scripts/claude-watch.py`). It is a hook because Claude Code
  bounds a background command at two hours and a hook only by its `timeout`.
  `session.watch_between_turns` says what it wakes for and when, and
  `Harness.watches_between_turns` why plain `--print` has none.
- **A hook watch under Pi**: the same watch, which Leaf's extension (`hooks/pi.ts`)
  starts as the session starts and as each run settles. When the watch exits with input
  and no run is going, the extension starts one.
- **Nudge-on-admission under Antigravity**: Antigravity keeps no background watch
  between turns. Instead, admission wakes an idle conversation directly via
  `agentapi send-message` (`harnesses/antigravity.py`, `antigravity_send_message`),
  and `PreInvocation` delivers the batch before the woken turn's first model step.
- **A model wait**: `leaf wait` runs the model starts itself. Every explicit wait prints
  the delivery; a large one comes in parts, and after the last part
  `leaf delivery ack <delivery-id>` advances the cursor before handling the batch, then
  `leaf wait` starts the next wait (naming the page again where no harness session holds
  it) and declares held pages open.
- **The adapter**: one detached process per Codex task, holding the task's wait
  lease and a lease of its own (`codex_run.py`), in the desktop app, an IDE extension
  or a terminal. Where the desktop app exposes a router that can start a turn in
  the chat, the delivery enters without a user message (`codex_desktop.py`).
  Otherwise the adapter queues the XML pointer as the task's next user message.
  Leaf reaches the task only through its hooks, its transcript and those two offers,
  and has no more control over a turn than under Claude Code.
- **The host**: a harness that drives App Server itself, as the website's container
  does, starting each turn directly (`worker/leaf_website`).

Every watcher watches every page the session holds, and every transport hands over the
same envelope (`../../skills/leaf/references/conversation-loop.md`, "Delivered event
batches"). What a watcher delivers is `delivery.deliverable`, which includes the
updates a page's previous owner received and left unanswered.

### The hook

Each harness registers its hooks in `hooks/hooks.json` (Claude Code),
`hooks/codex.json`, `hooks/pi.ts` or
`hooks.json` (Antigravity), passing its name to `leaf hook --harness`, and the hook
takes the session from its payload (`harness.hook_harness`). `hooks.py` owns what each
hook does before it reads a page. SessionEnd runs `leaf session-end`, which calls
`sessions.end_harness_instance`. `hook_transport.py` owns what the prompt,
tool-boundary and Stop hooks hand into a turn:

- Stop continues a turn for a page of the session's that has no running watcher and
  holds pending input or isn't a preview, and, where no watch follows the turn, for each
  update's task no start holds (`activity.turn_answers`), open own task not currently
  running (`activity.due_own_tasks`), and item marked running the running check hasn't
  asked about (`activity.marked_running`). Where a watch follows the turn, the turn ends
  on its answer, and the watch wakes a turn of its own for what it left.
- A wake for an update's task, an open own task or the running check is a reminder, given
  once since the item last moved (`wake.left_owed`); a restatement of an item already
  running is no move. The wake's own words name the item and what the agent can do
  about it, and whatever gives the reminder records it, so no disagreement between the
  watch and the turn it opens can wake the session again. Stop, the watch and a nudge
  read that one decision (`delivery.reminded`). A prompt only lists what runs, which
  records nothing, and a nudge gives no running check: the Stop of a harness that
  sends nudges gives it, and a turn the user cancelled starts no other for it.
- A page carrying `preview.json` owes no watcher for its status, since only a page
  handed to a user does.
- A hook hands a delivery over inline only where the harness will show the model all
  of it (`Harness.fits_hook_context`) and, for Claude Code, Pi and Antigravity, the
  hook records it before its deadline. Otherwise it hands over a pointer for
  `leaf delivery read`, whose single or final part acknowledges it automatically
  (unless `--no-ack` is passed).
- The prompt and tool-boundary hooks also carry the lines Leaf queued for the
  session's next step in `sessions/<session>.agent_queue`, such as what a command the
  agent ran noted beside its result, and take each off the queue once printed
  (`agent_queue.py`). Pi's extension runs no tool-boundary hook, so there the lines
  wait for its next hand-off of input. Only `vendoring.follow_copy` queues a line that
  wakes the session: what the follow noted, such as what held back a page's renewal, a
  server it left stopped, or why it refused the page. Once the turn has closed, a
  between-turn watch wakes the session with such a line, whether or not a page the
  session holds reads (following the queue's file itself, since no page's reading
  stamps it); where no watch holds the session lease and `Harness.input_wakes` is true,
  `wake.wake_queued` nudges the session with it directly, whether or not any held page
  reads.

`delivery.py` owns the ack: when each harness's hook output counts as read, and how a
handover the turn never confirmed becomes input again. Session death is neither
completion nor an explicit stop, so work status and the desired service stay as they
were.

### Serving again at the next prompt

Before it opens its turn or reads a page, the prompt hook serves again, as
`leaf server start` would, each page the session still means to serve whose ownership
or server is down, such as a resumed session's (`reconnect.py`, which lists the
exclusions). The turn hears only of a page that did not start. The hook then has its
own copy restart each server of the session's pages that another Leaf started
("Which Leaf runs a session").

### Nudging a session with no watcher

A watcher the session's own turns start can stop while the session lives on: a watch
fails or reaches its hook's timeout, or a model-run wait is stopped after the turn
ends. Claude Code's prompt hook starts a watch as each turn starts, so a turn an
interrupt ends still has one, except a turn whose prompt came before the session
held any page: its watch ended at once, so nothing watches once that turn claims a
page and is interrupted. Input that reaches the page after that has no watcher, and
the claimant's harness may offer a nudge, the one way to reach such a session.

Admission sends a nudge when an event is appended to a page whose claimant takes no
input, once per ending of its turn across the session's pages (`wake.wake_page`). An
interrupted turn runs no hook, so Claude Code also starts the watch as each prompt
starts, which waits while that turn runs and wakes for what an interrupt leaves
(`hooks.cmd_watch`). Where no watch holds the lease, the page's server sends for the
input an interrupted turn left once its presence look reads the turn ended by the
harness's record (`wake.wake_interrupted`). Claude Code's nudge is a user message through the session's messaging socket
(`harnesses/claude_code.py`, `message_claude_code_session`), whose docstring says
when the recipient holds it; a background job whose worker has retired is resumed
with the message as its next prompt instead (`resume_claude_code_job`).
Antigravity's nudge sends a system message through `agentapi send-message`
(`harnesses/antigravity.py`, `antigravity_send_message`) to wake an idle
conversation between turns, since Antigravity runs no background hook watch;
`PreInvocation` then delivers the input before the next model step. The adapter and the
host declare no nudge and need none: each queues or starts turns itself.

## Lifetime

Whether a session's end reaches a server is decided at launch and written in
`service.json`; which lifetime a serve chooses is `../../skills/leaf/references/serving-pages.md`,
"Page lifetime". A serve from an agent harness records the page's claim, and a serve
from a bare shell claims nothing. A claim on a persistent page comes and goes without
changing its service. A successor that arrives before a session server's final recheck
keeps that process, and one that arrives later revives the still-enabled service.
Neither changes the page's authored work status.

`leaf wait` revives an enabled service whose process has died, once per death, and
notes it (`server-restarted`). A revival is a start, so it is refused for a page this
Leaf cannot serve (`registry.storage.layer_record`). A page nothing will serve is lost:
never served, or one whose revival was refused or died again. A refused revival leaves
the service enabled until `server stop`. A lost
page ends a wait that names it, and a session's wait once no other live page is left,
with the `leaf server start` command that serves it. A watch between turns ends then
without waking the session, leaving the page to the next prompt, unless a line queued
to wake the session still waits. A stopped service is not lost (`session.Watch`): the
wait watches it without reviving it until the session's claim is dropped
(`leaf page close`, `leaf page release`) or the page changes hands.

### Which Leaf runs a session

A session's hooks, watch, pages follower and bare `leaf` commands run the copy of
Leaf its harness loaded, whose `bin/leaf` its hooks run, and a Codex task's adapter
starts from that copy too. Claude Code installs each update as a new copy without
`.git` and keeps a running process on the copy it loaded until `/reload-plugins`, or
until a new process of the session, such as a resume or a background job's wake,
loads the update. Codex, Pi and Antigravity each keep one copy and update it in
place, so the session's next hook runs the update. A path names no version there, so
Leaf identifies a copy by its path and commit, or without `.git`, by its path and
install timestamp (`layer.payload_provenance`).

In Claude Code, a hook that fails costs Leaf that one event. The next event's hook
tries again, so delivery comes back with whatever broke it, and nothing the user does
or forgets to do keeps it stopped. The conversation shows each error once a session
(`hooks/scripts/claude-hook`), and the line above the prompt shows the pages
follower's until one works (`hooks/claude-code.ts`). While the prompt hook fails, no
watch wakes the session, since nothing would hand over what it wakes for, and each wake
is a turn the user pays for (`hooks/scripts/claude-hook`). A page whose log
this Leaf can't read fails none of them: the hooks, the watch and the follower skip it,
and the prompt hook names it to the agent (`refusals.PageUnreadable`).

Delivery in Claude Code rests on command hooks alone. Claude Code can leave Leaf's hooks
module out, or run it and skip some of its events, for reasons a user doesn't choose
(`hooks/claude-code.ts`), so the module adds the line above the prompt and the
conversation's forks, and nothing the user's input waits on. Where settings turn off
command hooks too, taking a page tells the agent so, with the `leaf wait` that then
carries the page's input (`Harness.hooks_silent`).

Each hook records the root of the Leaf it runs (`sessions.record_hook_seen`). At the
session's next hook, a page at an older protocol is renewed (`layer-registry.md`,
"Page protocol"). The skill the agent read is the harness's to renew: Leaf tells
the agent nothing when an update or a merge changes it (`commands/hooks.py`).
`server start` from another Leaf restarts a page's server under that one at the
same address (`hosting.start_page`).

Every `leaf` binary acts for the session its environment names
(`harness.session_harness`): bare `leaf` runs the copy the harness put on `PATH`,
and invoking a checkout's `bin/leaf` runs that checkout for the session. Only the
session holding a page serves the page or changes its layer record, its server up or
down (`service.refuse_held`); another session takes the page over first by claiming
it. Whether a claim holds its page comes from its session's record alone, whatever
harness the claim names (`service.held_elsewhere`).

A Leaf reads a session's lifecycle record and its claims only at its own shapes,
and reads a page as held while a claim of another shape stands, or a lifecycle of
another shape for a claim's session whose generation this Leaf's record doesn't name
(`service.page_holder`). So across an update that changes either record's
shape, the session's pages stay held: no terminal re-initializes them, no `leaf wait`
takes their input, and another session takes them only by claiming them, which ends
the claim at every shape (`service.publish_claim`). One that changes the lifecycle's
shape meets the session as a resumed one: its first prompt under the new Leaf starts
a generation and serves its pages again (`reconnect`). One that changes the claim's
shape leaves the new Leaf no claim of the session's to read, so nothing follows its
pages to the new copy and their input waits until the session takes each again with
`leaf page claim`, which also renews a page the update left at an older protocol.
`leaf server start` takes such a page over only at this Leaf's protocol, and
otherwise refuses it naming the claim, since only a page's holder renews it
(`vendoring.renew_for_serve`). A session that ended under the older Leaf leaves that
Leaf's lifecycle standing, so its pages stay held for the newer one until an agent's
session takes each over the same way.

A page server or Codex's adapter outlives the hooks that start it, and asks on each
pass whether a new copy stands at its own path (`loaded_copy.LoadedCopy.replaced`),
as Codex, Pi and Antigravity put one there, and hands over to that copy. Where the
update also changes the shape of the session's lifecycle or claim, the new copy
can't yet read who holds the page, so the server goes on serving under its own Leaf
and hands over again once the session takes the page under the new shape
(`server_lifetime.stop_when_service_ends`). A watch between turns asks the same, and
under Claude Code each turn's hooks also start a new watch from the session's copy,
which supersedes an older one (`session.watch_between_turns`). Claude Code puts an
update at a new path instead. The first hook that runs a new copy for the session,
and each prompt hook under any harness, has its own copy restart each server of the
session's pages that another Leaf started, at another path or replaced at this one
(`reconnect`, `layer.other_serving_leaf`). That move skips a server a git checkout
at another path started, and a developer preview's (`service.is_preview`).

An update that moves the page protocol leaves the session's pages at the old one.
The restart of each page's server renews the page first, as the session's next hook
would (`vendoring.follow_copy`), and the renewal restarts the server itself; the
successor adapter or watch delivers the page's input once the renewal lands. What
the follow notes, such as what held the renewal back, a server it left stopped, or
why it refused the page, is queued for the session's next step, and wakes an idle
session through its between-turn watch or an unwatched nudge (`wake.queue_waking`).

A server whose service is persistent, or whose page a live session holds, has the copy
at its path restart it at the same address, for the session holding the page where
one does, and serves meanwhile (`server_lifetime.stop_when_service_ends`); a restart
the session's hooks ask for keeps the address too. The adapter releases its leases and starts a
successor from the copy at its path. It holds the
task's start lock until the successor holds its leases and its transport answers, so a
claim meanwhile waits and then joins the successor (`codex_run.py`). Until then, a hook that
reads the adapter lease without the start lock finds no adapter. Pi's watch lets its
lease go and execs the new copy's watch with the payload that started it, so the
process Pi's extension started stays the one it reads and stops (`hooks.main`).
Until the new watch takes the lease, a reader finds no watch, and the new watch's
first pass reads the input that arrived meanwhile.

### A session's files

Every file a session keeps in the state home's `sessions/` carries its name
(`state.session_file`), and its end removes those nothing will read again
(`sessions.end_session`). While a claim still names an ended session, its lifecycle,
session lock, and other files stay, since the page shows that session's turn from the
lifecycle; its runtime record (`sessions.SESSION_RUNTIME`) is removed (a suspended
instance whose owner outlives it keeps only `root` via `sessions.end_harness_instance`,
so a copy replacing it in place still renews its pages through `vendoring.renew_held`).
A session's end removes every file no process holds a lock on, of every shape, unless a
claim on a page that still stands names it (`claims.held_claims`). Each page server, as
it starts, also retires every session of this `SESSION` shape that no claim names and
that has ended, or whose owner ended without a SessionEnd
(`service.retire_dead_sessions`). It skips a session with a lifecycle of a newer shape,
and a live one with no owner yet, which `owner_lives` can't tell from a dead one. A
session that never used Leaf ends without writing a file.

### Starting a server

`server start` prepares delivery before it acquires the page, so a newly ready Codex
adapter can't retire for lack of pages during the handoff; `leaf page claim` prepares
the harness's delivery and then publishes the claim without serving. Persistent and
temporary serves prepare no delivery.

A serving producer holds the page lock from bind through acceptance, so a second
start or a stop never adopts an uncommitted listener. Every change to which server
runs a page, a start, a stop, a restart (`page init`, a renewal, a server following
another copy) or a revival, holds the page's serving lock from the reading that
decides it until the change is complete, and the page's server never takes it
(`leases.serving_locked`). A second change waits, then decides from what the first
left: a stop made during a restart stops the server the restart started, and a
revival finds it serving. Every claim is published or withdrawn under that lock
too, so a session that takes the page during a restart takes it once the restart
is done. A hook bounds its wait by its deadline and is refused past it. A refusal
or cancellation before acceptance leaves the previous claim, service and preview
watcher as they were. The lock order is page, then session
(`transaction.PageTransaction.publishing_claim`): the commit verifies the
session's owner (`service.claim_is_active`), publishes the service and then
the claim, and does no other harness or network work while it holds them. Each
acquisition has its own id,
so a rollback compares claim publications rather than lifecycle fields or timestamps.
`hosting.claim_and_start` and `detached.py` own the handshake that accepts a start and
the cleanup an unconfirmed one leaves.

Taking new input from a page needs the session's claim active, but recording what the
session's task already took or answered there needs only that the claim names the
session and the session has not ended (`service.claim_names_session`).

### Adapter lifetime

Desktop Codex unloads an idle instance without ending the chat, so an existing chat
keeps its server and adapter across inactivity and unload, and loses them only on
archive, deletion or transfer. A desktop claim requires the chat's validated
native transcript (`codex_transcript.py`). A hook supplies its path or the claim
finds it among Codex's live sessions.

The adapter follows the session's page ownership, not the pages' declarations, and
retires once ownership ends (`codex_run.py`).
