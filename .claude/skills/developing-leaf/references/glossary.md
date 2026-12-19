# Leaf glossary

The register of every concept Leaf names, from the page a user sees and operates to the
events, records and commands behind it. Use these names in element declarations, Python,
JavaScript, CSS, CLI help, visible copy, tests, examples and references. Where an
existing name disagrees, rename it rather than adding an alias. The rules about a
protocol concept live in the reference or module header that owns it, such as
`src/leaf/events.md`; the glossary holds its names and the rules for visible copy. The
glossary is two files: this one holds the words the user reads and the concepts behind
the page's work, and `glossary-page.md` the page itself, its elements, reading
structure, chrome, margin and keyboard.

A term gets an entry once current behavior gives it a stable identity. Name the
narrowest established kind, and use the web platform's or UI design's name where one
exists (a drawer, a focus ring, a sticky header, a full-height layout). Give familiar
terms precise Leaf-specific definitions where needed; a name need not express every
rule of the concept it names. Qualify a noun another web or Leaf concept also uses.

A rename starts from the concept's row. Change the row first, then the name in every
layer the row lists, and then search prose, CLI help and visible copy for the row's
retired words, which a rename of identifiers leaves behind. The rename and the search
both cover the hand-written JavaScript in examples, page widgets, tests and dev tools:
`rg --hidden` already skips the generated `.js` that `.rgignore` lists, so add no `.js`
exclusion of your own. Python files hold JavaScript too, in the scripts they pass to
`evaluate`, so search them for a renamed field's JavaScript forms (`.name`, `name:`) as
well as its Python ones (`["name"]`): a stale read there returns `undefined` and fails
far from the line, if at all.

The register's tables give each concept's **Identity** and its name in each layer:

- **Log**: the event kind or field that records it (`src/leaf/events.md`);
- **Served**: the field `leaf page state` prints or the browser's served state holds
  (`src/leaf/serving/served_state/state.schema.json`);
- **CLI**: the command, flag or argument an agent types, or a field a command prints;
- **Page**: the words the user sees;
- **Retired**: words that must not name the concept in any layer.

An empty cell means that layer has no name for the concept. A retired word that still
shows in another cell names code a rename has yet to change.

## Reader-facing words

Use these words in UI labels, command help, errors and prose. Protocol fields and
implementation terms keep their exact spelling where the reader needs them.

| Term | Meaning and visible use |
|---|---|
| **Page** | The document the user reads and acts on |
| **Response** | Work owed to user input of unknown kind: “2 responses owed” |
| **Answer** | The current value of a question, or the response that settles an update's task; there is no separate Answer record |
| **Queued for Claude** | On a held page, an update no turn has taken in (`waiting` and not `taken_in`), whether or not the log has accepted it or a harness queue holds it, in Leaf's italic voice with the agent's name; past the pickup grace it reads **Still queued for Claude** |
| **No session holding page** | On an unheld local page (`presence: "gone"`), an unpicked update (`waiting` and not `taken_in`, or `stalled` with reason `undelivered`), in Leaf's italic voice, in place of **Queued for Claude** and **Still queued for Claude** |
| **Delivered** | An update a harness has handed into the agent's turn (`waiting`, and a turn has taken it in: `taken_in`), in Leaf's italic voice. Delivered doesn't mean work has begun |
| **Starting the agent** | On leaf.page, an update sent while the page's agent has no running container, until the server has it (a `local` send that is `launching`), in Leaf's italic voice. The agent's container starts for that update, which waits seconds; updates sent after it reach the running container |
| **On it** | The agent has explicitly started this task, or a progress message of its own follows the update in its thread, such as one a line fork posts (state `running`); page activity alone doesn't mean it has |
| **Threads** | The On view's tab in the floating panel, listing threads, with the user's drafts under **Drafts**. Once the user closes a draft's comment box, the margin shows a reply or edit draft as a grey dot on its thread's entry (marking a resolved thread's entry **Resolved · Draft**), a new comment's draft as an entry of its own, and the Leaf icon a grey dot |

The user is talking with the agent on the page, so every visible string about the work is
said by the agent or by Leaf (`base/voice.js`); names and positions are said by no one
and take the interface's face. Surfaces adjust only font size to show visual hierarchy;
font style identifies each voice everywhere:

| Voice | Style | What uses it |
|---|---|---|
| **Agent** | Regular upright (same typeface as agent messages) | Text the agent wrote (status lines such as “running the browser suite”, messages, task titles), plus labels backed directly by an agent command: **On it** (started an update or posted a progress message after it), **Your turn** (agent asked a question), **Still to do** (open promise), **Later** (deferred promise), **Waiting on …** (on-hold promise with the blocker the agent named, e.g. “Waiting on CI”), **Answered** / **Replied** / **Edited**, and promise outcomes (**Done**, **Dropped**). |
| **Leaf** | Italic of the agent's typeface (like stage directions) | Everything Leaf infers from the harness or clock: receipts (“Queued for Claude”, “No session holding page”, “Delivered”), stalls or failures (“Stopped”, “Gone quiet”, “Not answered”), stopped turns (“Stopped 3m ago”), terminal prompts (“Question waiting in the terminal”), and instructions about the agent (“Not answering — nudge the terminal”). Also Leaf's own notices (“Updated to v4”), unread counts (“2 unread”), thread state (“Resolved”), connection status (“Lost the connection — reconnecting”), errors, and empty-input placeholders ending in an ellipsis (“Reply…”, “Comment…”, “Find text…”, “Filter files…”). |
| **Interface (said by no one)** | Default upright UI typeface | Control names, list names, and UI labels (“On Me”, “Threads”, thread titles, Draw mode), plus positions and timestamps (“3 of 11”, a time). |

- **Controls that show the agent's words:** Any control that can show the agent's words,
  such as the comment field, uses only the agent's upright style and Leaf's italic style.
  There, interface names and positions use Leaf's italic so they aren't mistaken for the
  agent's words.
- **Leaf's phrasing:** Use a state or past participle, never an elided first-person “I”
  (“Got it”, “Couldn't answer”, “Need your approval”). When the page is working and the
  agent hasn't written a status line, Leaf shows “Working” in its italic voice instead of
  guessing the agent's words. Rejected alternatives: putting Leaf's inferences in the
  agent's upright voice (“Got your comment”, “Working on it”, “Got it”), which puts
  Leaf's words in the agent's mouth; and showing nothing, which leaves the panel field
  blank.
- **No third-person narration of the agent:** Don't narrate the agent from outside
  (“Claude is working”, “Waiting for Claude”), which inserts a third party between the
  user and the agent. Name the agent only when the agent isn't acting (“Queued for
  Claude”) and in the panel's idle line (“Claude awaits”, which the user chose over
  “Ready” alone).

The agent's lines don't use the first person, so *me* and *my* always mean the user:
**Me** as an author, **Waiting on me** and **On Me**, **my change**, and commands such as
**Edit my last message**. Never narrate what the user saw, decided, or is doing (*since
I last looked*), because Leaf can't know it. Text addressed to the agent, such as
`instructions` and event handling, uses the second person, as does the website's prose to
a visitor.

Visible copy is personal, not technical: it speaks of the user, the agent, and the page,
never of the machinery between them. Say what the user did (“Moved to Done”) or what the
agent is doing, not that something was sent, logged, stored, or retried. Name the
machinery only when the user must act on it, such as an unreachable server asking them to
keep the tab open.

Name an update's kind when it is known: a **comment**, **reply**, **choice**, or
**reaction**; in protocol text a widget's update is an **action**, after its event kind.
*Input* stays a mass noun (“waiting for input”). Only the user's input is an update: a
worker's news is a **report**, and the agent's interim thread message is a **progress
message**. Update counts don't include revisions. When the kind is known, say **answer**
or **reply** rather than *response*; On *agent* lists an update's task a reply answers
as **Reply**, and the task a press on a page widget opens as **Answer**. Undo keeps its name regardless of which widget action it
takes back.

**Not on this page right now** means no agent session holds the page, in the panel's
status. **Page closed — the agent left** means an unheld local page's server is no
longer reachable, in the panel's status.

## Questions and tasks

The page's work has two sides, each a record that says where it stands in the fields of
`src/leaf/base/standing.py`: a question on the user (`src/leaf/log/questions.py`) and a
task on the agent (`src/leaf/records/tasks.py`). A question's `source.kind` says what
asks it and a task's what opened it. The On lists select from both
(`src/leaf/serving/served_state/on_lists.py`), and `src/leaf/records/plans.py` owns the
plan. No word names both sides at once: a collection of both is the two lists, or the
records' standing.

| Concept | Identity | Log | Served | CLI | Page | Retired |
|---|---|---|---|---|---|---|
| **Question** | What a widget or an agent's message asks the user, under a stable id. A thread is never one | | `questions`, `Question`; a row's `kind: "question"` | `questions` in `page state` | **On Me** | *obligation*, *item* |
| **Widget question** | A widget's question to the user, declared by `awaits`; id `widget:<id>` | `action`'s `answered` | `source.kind: "widget"` | `--gates widget:<id>` | the widget's own word | *widget decision* |
| **Message question** | A question an agent message asks in words; id `message:<id>` of the message that first asked it | `question` on a `comment` or `reply` | `source.kind: "message"` | `--question [ID]`, which declares the user's move; an ID asks one again | **Reply** | |
| **Task** | What the agent owes: work an update of the user's or the agent's own promise opened, under the id of the event that opened it, which `leaf task` acts on | `start`, `task_status` | `tasks`, `Task`; a row's `kind: "task"` | `leaf task`, `tasks` in `page state` | **On Claude** | *obligation*, *to-do*, *owed update*, *owed page action*, *item* |
| **Update's task** | A task an update the user handed over opened; id the update's event id. The answer to the update settles it | the user's event | `source.kind: "update"` | `thread reply <answer.ref>` | **Reply** | *owed update*, *`update:`* |
| **Press on a page widget** | A user's action on a page widget that answers its question; the task it opens is settled by `done` rather than a reply | `action`; `task_status` with `done` | `answer.kind: "status"` | `task status PAGE ID done` | **Answer** | *owed page action*, *owed page update* |
| **Promise** | A task the agent opened of its own accord, owed until it ends | `task`; a `reply`'s `task` | `source.kind: "promise"` | `task create`, `--task TITLE` | **Still to do**, **Later**, **Waiting on …** | *to-do*, *`todo`* |
| **Answers owed** | The answers the agent owes on its open update tasks, each with the operation that gives it | | `activity.answers` | `activity.answers` in `page state` | | *`activity.obligations`* |
| **On list** | On Me, the open questions on the user and the tasks handed back to them, or On *agent*, the agent's open tasks | | `on_lists.on_user`, `on_lists.on_agent` | `on_user`, `on_agent` | **On Me**, **On Claude** | *queue*, *`queues`*, *Tasks* |
| **Done items** | Ended questions and tasks, listed under **Done** at the foot of the On view | | `on_lists.done` | | **Done** | |
| **Resend** | An update's task a harness handed back, which waits on the user to send the update again | | `reason: "handed_back"` | | **Not answered**, **Send it again** | |
| **Plan** | The agent's outline of the page's work, arranging tasks and questions it doesn't own | `plan` | `plan` | `task plan` | **Plan · …** | |
| **Step** | One entry of a plan: a heading, a goal at depth 0, or work naming a task or question | `steps` | `steps`, `PlanStep`, `item.kind` | `depth`, `title`, `task`, `item` | a heading's **N of M** | |

A *waiting* status always names what it waits on: **Waiting on me**, **Waiting on
Claude**, or the blocker an on-hold promise names. A label that leads into an On list,
such as **Next On Me** or **New On Me**, writes the list's name in title case, as **On
Claude** is, while a phrase about what waits on the user keeps *me* in lower case, as in
**Nothing waiting on me**. On Me's By kind grouping names a question by its widget's
word (its `aria-roledescription`, or the `word` its module registers with
`defineWidget`). Prose about no particular agent writes `On <agent>`. Resolved threads
appear under **Resolved** at the foot of Threads, collapsed to that heading until the
user opens it, and a widget may call its own submit control Done, as a multiple-choice
`lf-options` does.

## Standing and the agent's line

`src/leaf/base/standing.py` owns where work stands, which every record and surface reads
in the same four fields; `src/leaf/records/activity.py` adds what the claim and the
harness say, and `src/leaf/records/tasks.py` owns starts.

| Concept | Identity | Log | Served | CLI | Page | Retired |
|---|---|---|---|---|---|---|
| **Standing** | Where a piece of work stands, in the four fields below | | `next_actor`, `state`, `reason`, `outcome` | | | |
| **Next actor** | Whose turn it is: the user's, the agent's or nobody's | | `next_actor` | | **Your turn**, **Waiting on me**, **Waiting on Claude** | *whose move* |
| **State** | `waiting`, `running`, `stalled`, `later`, `on_hold` or `ended`; the page's own reads `idle` while no current work is owed (including `later`-only plans) | `state` on `task` and `task_status` | `state` | `waiting`, `running`, `later`, `on_hold`, `done` | **Still to do**, **On it**, **Later**; On *agent*'s **Running**, **Stalled**, **Up next**, **On hold** | *lane*, *blocked*, *held up*, *active*, *on-hold*; *done* as a state |
| **Reason** | What a state leaves out: `terminal` on items, `handed_back` on waiting updates, and `stopped`, `quiet`, or `undelivered` on stalled items and page activity | | `reason` | | **Waiting in the terminal**, **Not answered**, **Stopped**, **Gone quiet**, **Still queued** | *awaiting_user* |
| **Intervention** | Operational action the page asks of the user, independent of On Me: `terminal` (dialog in agent's window), `nudge` (away with a stranded update), `reclaim` (unheld page with owed updates), or null | | `activity.intervention` | | **Waiting in the terminal**, **Not answering — nudge the terminal**; amber warning tone for `reclaim` | |
| **Outcome** | How an `ended` item ended: `done`, `failed` or `dropped` | `task_status`'s `state` | `outcome` | `done`, `failed`, `dropped` | **Done**, **Failed**, **Dropped** | *withdrawn* |
| **Start** | The agent's word that it has an item in hand, standing until it says otherwise | `start` | `start`, `started_by` | `task status PAGE ID running --text LINE`, `--running` | **On it** | |
| **Status line** | A start's text: what the agent says it is doing | `start`'s `text`; an ephemeral `reply`'s `text` with its `start` | `activity.detail`, `Workflow.detail` | `--text` with `running`, `--running LINE` | the agent's words, or **Working** | *working status*, *status sentence*, *Working line* |
| **Progress message** | An agent reply posted as interim progress, outside turns and settlements | `reply` with `ephemeral: true` | `ephemeral`; `completed_by` once it ends | `--ephemeral` | a dim line in its thread | *progress line*, *progress reply*, *progress note*, *working line* |
| **Working message** | The agent's current line in a thread, shown where it was posted until an answer replaces it | | `Workflow.detail`, `detail_seq` | | | |
| **Handover** | The agent's word that its turn's saved source is handed over, putting down every earlier start | `handover` | `handover` | `leaf wait` | | *declaration*, *status* |

## Delivery

`src/leaf/agents/delivery.py` owns deliveries, pickups and acks, and
`src/leaf/records/workflows.py` each update's receipt. `src/leaf/session-lifetime.md`
owns watchers, wakes and nudges, and `src/leaf/agent-context.md` every path that puts
text into an agent's context.

| Concept | Identity | Log | Served | CLI | Page | Retired |
|---|---|---|---|---|---|---|
| **Receipt** | What the page shows of how far a handed-over update has got; its record is the update's workflow | | `workflows`, `Workflow`, `taken_in`, `counts.undelivered` | | **Queued for Claude**, **No session holding page**, **Delivered**, **On it** | *delivery*, *seen*, *unseen* |
| **Delivery** | The envelope that hands an agent its pages' new updates, one batch per page | | | `leaf wait`, `leaf delivery read`, `<leaf-delivery>` | | |
| **Pickup** | The record that updates reached the Codex queue, entered a turn, or were given up | `pickup` (`queued`, `opened`, `failed`) | `delivery_seq`, `delivery_session`, `delivery_turn` | | **Delivered**, once `opened` | *receipt* |
| **Ack** | The confirmation that a whole delivery reached the agent's context, which moves the page's acknowledgement cursor | `ack` | `cursor`, `user_unacknowledged`, `unacknowledged`; a presented delivery's `ack` | `leaf delivery ack`, `acknowledge`, `--no-ack` | | *receipt*, *pending*, *unacked* |
| **Transport** | A route that hands a delivery into a turn: a hook, a watch, `leaf wait`, Codex's adapter or a host | | | `leaf wait` | | |
| **Adapter** | Codex's detached process per task, which holds the task's wait and queues or starts its turns (`agents/codex_adapter.py`) | | | `leaf codex run` | | |
| **Follower** | The process that follows a session's held pages for its hooks module (`hooks.cmd_pages`) | | | `leaf hook --pages` | | *carrier* |
| **Wake** | A line that starts a session's next turn between turns, from its watch or a nudge (`agents/wake.py`) | | | | | |
| **Reminder** | A wake about what the ended turn left owed: an update's task, a waiting promise or the running check | | | | | *idle wake* |
| **Nudge** | A message through the harness that wakes a session no watch follows | | `input_wakes` | | **nudge the terminal** | |

## Sessions and turns

`src/leaf/session-lifetime.md` owns claims, holds, presence and turns, and
`src/leaf/agent-context.md`, "Background forks", owns forks.

| Concept | Identity | Log | Served | CLI | Page | Retired |
|---|---|---|---|---|---|---|
| **Agent session** | One harness session of the agent, the identity behind its events and claims | `session`, `agent` | `claim_session`, `session_name`, `session_alive` | | **Agent session** | |
| **Browser tab** | One browser tab's temporary interaction with a page: its focus, scroll, selection and throwaway exploration | | | `page observations --tab`, each row's `tab` | **this tab** | *user session*, *browser session*, *diagnostic session*, *view session*, *session*, *--session* |
| **Claim** | A session's record that it holds a page | | `claim_session` | `page claim`, `page release`, `page close` | | *connect* |
| **Hold** | A session holds a page while its live claim names the page | | | `page list` | | *own* |
| **Presence** | Whether anyone is there to take input: `here`, `away` or `gone` | | `activity.presence` | | **Away**, **Not on this page right now** | |
| **Harness turn** | One turn of a session's harness, from its prompt to its end | `turn` | `turn`, `turn_opened`, `turn_closed`, `live_turn` (`busy`, `terminal`, `idle`) | | **Stopped 3m ago** | *waiting* as `live_turn.state` |
| **Worker** | A helper the agent starts, which writes as the agent | `report` | `reports` | `page report` | | *background subagent*, *background agent*, *delegate* |
| **Fork** | A background model call Leaf starts from a session's conversation: the turn-end check, or a line, summary or repair fork | | | | | |

## Threads

`src/leaf/events.md` owns threads, anchors and messages, and
`skills/leaf/references/threads.md` says what each thread command does for the user.

| Concept | Identity | Log | Served | CLI | Page | Retired |
|---|---|---|---|---|---|---|
| **Thread** | One conversation, keyed by the id of the comment that opened it | `thread` | `threads`, `Thread` | `leaf thread` | **Thread**, **Threads** | |
| **Message** | One comment or reply in a thread | `comment`, `reply` | `msgs`, `Message` | `MESSAGE` | | *turn* |
| **Comment** | The message that opens a thread, from either side | `comment` | the first of `msgs` | `thread create` | **Comment…** | |
| **Reply** | A later message in a thread, from either side, answering or not | `reply` | | `thread reply` | **Reply**, **Reply…** | |
| **Reaction** | A comment or reply whose content is one emoji | `emoji` | `emoji` | `--emoji` | **Add reaction**, **Other responses** | *response* |
| **Anchor** | Where a thread stands on the page | `anchor`, `anchor.element` | `Thread.anchor` | `--quote`, `--element`, `--part` | **§ …** | *section* and `--section`, for the element it names |
| **Passage** | The text a comment points at, a list of `{node, start, end}` segments (`src/leaf/validation.md`) | `quote`, `prefix`, `suffix` | | `--quote` | | |
| **Visual part** | A declared part of a picture that a comment can point at | `anchor.part` | `parts` | `--part` | | *visual*, for the part |
| **Resolution** | The closing in force on a thread: a `resolve` by either side, or a widget action whose answer names the thread | `resolve`; an `action`'s `meaning.answer` | `Thread.resolved` | `thread resolve`, `--resolve` | **Resolve**, **Resolved** | *close*, *settle* |
| **Reopen** | Ending a thread's resolution, explicitly or by a substantive reply or the user's edit | `reopen` | | `thread reopen` | **Reopen**, **Reply to reopen…** | *unresolve*, *settle* |
| **Page comment** | A thread about the whole page, with no place on it | `comment` with no `anchor` | `anchor: null` | `thread create` with no `--quote` or `--element` | **Comment on the page**, **The page** | *general*, *page-level*, *unanchored* |
| **Detached thread** | A thread that claims no place on the page: detached by a reply or a revision, or quoting words that repeat | `anchor: null` on a `reply` or `reanchor`; `anchor.detached` | `anchor`, `gone_element` | `--detach` | **Not in the latest version**, **Not found** | |

## Page source and versions

`src/leaf/page-storage.md` owns a page's files and revisions, and `src/leaf/events.md`
the events that activate and stamp them. *Draft* names two concepts, each shown in its
own context.

| Concept | Identity | Log | Served | CLI | Page | Retired |
|---|---|---|---|---|---|---|
| **Saved source** | The author's working `index.html` and `page/` tree | | `source` | `PAGE/index.html` | | *saved edits*, *mutable source*, *current source*, *current draft*, *editable source* |
| **Activation** | Making changed, valid saved source live as the page's next revision | `activation`, and the `activation` field naming its bundle | `active.activated_at` | “activates saved source” | | *publish*, *publication*, *published page* |
| **Revision** | A changed, valid source once activated: immutable, numbered in order | `revision` | `active.revision`, `revision_labels` | `--revision N` | **r8** | *version* |
| **Version** | A revision the agent stamped with the next public number | `version`'s `version` | `versions`, `active.version` | `page stamp`, `--version N` | **v4**, **Showing v4**, **Versions** | *public version* |
| **Version note** | The agent's words stamping a version | `version` | `version_notes` | `page stamp --text` | the note beside its version in **Versions** | *changelog*, *note* |
| **Draft** (source) | A revision no version stamps, as the live one is until the next stamp | | `active.version: null` | `page export --draft` | **Draft**, **Showing Draft** | *Latest edit* |
| **Draft** (comment) | Words the user wrote in a comment box and hasn't sent, kept with what they are about | | `drafts`, `Draft` | | **Draft**, **Drafts** | |

Versions names the version the user last saw **v3 (last seen)** while the page has
changed since.

## Versions and identities

A page has a version and a revision ("Page source and versions"), and on their own those
words mean the page's. Leaf tells other states apart by values such as those below, each
named with the thing it belongs to, as in *Leaf version* and *page protocol*. About this
page shows the page's in one block and Leaf's in another.

| Concept | Identity | Log | Served | CLI | Page | Retired |
|---|---|---|---|---|---|---|
| **Leaf version** | The commit a Leaf runs, with its date and whether it has uncommitted changes; an install whose commit is unknown has only the time it was installed (`layer.payload_provenance`) | | `layer.producer` | `leaf --version` | **Leaf version** | |
| **Runtime** | A digest of the browser files a Leaf ships, its bundled packages' included; a tab whose own differs from an answer's reloads (`runtime_selection.ServingRuntime`) | | `Leaf-Runtime`, `data-lf-runtime-identity` | | **Runtime** | |
| **Page protocol** | The number of the event log's schema, raised by hand in `$events.protocol`; a Leaf serves only pages whose `layer.json` names its own (`src/leaf/layer-registry.md`, "Page protocol") | | | | **Protocol** | *protocol version* |
| **Record format** | The number of one kind of record's schema, in the `format` of each record Leaf keeps beside a page's log (`state.Record`) | | | | | |
| **Event sequence** | An event's place in the page's log, counting from 1 | `seq` | `through_seq` | `page events --after` | | |
| **Data version** | A digest of what the page's data sources hold, which spares a tab the data it has (`data.data_version`) | | `data.version`, `Leaf-Data-Version` | | | |
| **Source revision** | A digest of one data source's value, which says whether a comment was made on the value it holds now (`data.value_revision`) | an anchor's `source_revision` | a source's `revision` | `data set` | | |
| **Layer identity** | A digest of the packages a page's layer composes: each one's name, and the files a browser receives of each Leaf doesn't ship, an installed or copied package; a tab whose own differs reloads (`layer.layer_identity`) | | `layer.identity`, `$layer.identity`, `Leaf-Layer`, `data-lf-layer` | | | *layer generation* |
| **Execution identity** | A digest of the runtime, layer and captured files a revision's document can load, which their address names (`runtime_selection.executing`) | | `/revisions/<identity>/` | | | |
| **Executable digest** | A digest of what an open tab can't take in place, such as a revision's scripts and its package selection (`revision_artifact.py`) | | `active.executable`, `lf-executable` | | | |
| **Server incarnation** | One run of a page's server (`server.SERVICE`) | | `server_id`, `Leaf-Server` | | | |
| **Release** | One build of leaf.page | | `release`, `Leaf-Release` | | | |

## The user's input

`src/leaf/events.md` owns events, admission and undo.

| Concept | Identity | Log | Served | CLI | Page | Retired |
|---|---|---|---|---|---|---|
| **Update** | One input the user sends the agent, of any kind; several of mixed kinds are updates too | the user's `comment`, `reply`, `edit`, `action` … | `Workflow.input`, `source.kind: "update"` | | **Updates are saved** | *move*, *feedback*, *input* as a count noun, *gesture* |
| **Action** | A user's update through a widget, after its event kind | `action`, its `verb` | `state`, `Projection.actions`, `ActionWords` | | | *gesture* |
| **Report** | Widget state the agent or a worker writes, provisional until a stamped version settles it | `report` | `reports` | `page report` | | |
| **Gesture** | Pointer or key input, in the platform's sense | | | | | |
| **In force** | An event no undo withdrew and no restating revision or version note retracted (`events.InForce`) | | `in_force` | | | *stands* |
| **Withdrawn** | An event the user's undo took back, which the log keeps | `undo`'s `undoes` | `withdrawn` | | **Deleted**, **withdrawn**, **Undone: …** | *undone*, *taken back* |
| **Undo** | Withdrawing one of the user's undoable events: a comment, reply, reaction, resolve, reopen, action or edit (`records/undo.js`) | `undo` | `undo` | | **Undo**, **Undo: …** | |

## Pages, packages, and layers

`src/leaf/page-storage.md` owns the page directory, and `src/leaf/layer-registry.md`
composition and the layer record.

| Concept | Identity | Log | Served | CLI | Page | Retired |
|---|---|---|---|---|---|---|
| **Page directory** | The directory holding a page's source, revisions, selected layer, data, media and event history | | `page` | `PAGE` | | |
| **Page listing** | The disposable record a serving page publishes in `<state-home>/page-listings/<page-key>.json` for neighbouring pages, `leaf page list`, and the Claude Code band (`base/page_listings.py`) | | `LivePage` (plus `url` in `/api/pages`) | `page list` | | *row*, for a serving page's published listing; *neighbor row* |
| **Package** | One composable source directory of declarations and their payload. Its code runs in the page document beside every other script, so a package bounds reuse, not reach | | `layer.packages` | `leaf package`, `page init --package` | | |
| **Leaf layer** | One checked composition of the packages a page selects | | `layer` | `page reference` | | |
| **Registry entry** | One keyed record of a layer's registry: a Leaf element type's, or an idiom's under its CSS selector | | | a key of `page reference` not starting with `$` | | |

For an authored occurrence say *Leaf element*, never *instance* alone.
