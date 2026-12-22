# Leaf glossary

The one name each concept has in Leaf's interface, CLI, code, tests and prose. Before
naming something, search this file for the words you have in mind, wrong ones included.
Each row is one line, so a match shows the whole entry: the name, what it is, the words
that name it in each layer (`code` in the event log, the served state, the CLI or a
module; “quoted” on the page), and under **Not**, words that must not name it. The
module or reference named above a table owns the concept's rules.

A concept with no row takes the name the web platform or UI design already has for it (a
drawer, a focus ring, a sticky header), qualified where Leaf uses that word for
something else (the version picker). Give it a row here once current behavior gives it a
stable identity.

Where an existing name disagrees with its row, rename it rather than adding an alias.
Change the row, then every layer, then prose, CLI help and visible copy. Search with
`rg --hidden`, and cover hand-written JavaScript in examples, page widgets, tests and
dev tools, and in Python `evaluate` strings.

## Reader-facing words

The user is talking with the agent on the page. Every visible string about the work is in
the agent's voice or Leaf's, while names and positions are in neither. A surface sets
only the size, so the face tells the user who is speaking (`base/voice.ts`):

| Voice | Face | Says |
|---|---|---|
| **Agent** | Regular upright | What the agent wrote (a message, a status line, a task's title), and a label that rests on a command it ran: “On it”, “Your turn”, “Still to do”, “Later”, “Waiting on CI”, “Answered”, and an own task's “Done”, “Failed” or “Dropped” |
| **Leaf** | Italic | What Leaf infers from the harness or the clock (“Queued for Claude”, “Delivered”, “Stopped 3m ago”, “Gone quiet”, “Not answered”, “Working” until the agent writes a status line), its notices and errors, unread counts, “Resolved”, and an empty field's prompt, ending in an ellipsis (“Reply…”, “Find text…”) |
| **No one** | The interface's upright face | Names of controls, lists and threads, positions (“3 of 11”) and times. Beside the agent's words in one control, such as the comment field, names and positions take Leaf's italic |

- **Leaf's phrases are a state or a past participle** (“Gone quiet”, “Delivered”). Leaf
  doesn't put words in the agent's mouth (“Got it”, “Working on it”) or narrate it from
  outside (“Claude is working”, “Waiting for Claude”). It names the agent only where the
  agent isn't acting (“Queued for Claude”, “Claude awaits”).
- ***Me* and *my* are the user** (“Waiting on me”, “my change”), since the agent's lines
  don't use the first person. Don't narrate what the user saw, decided or is doing.
  Instructions to the agent, and the website's prose to visitors, say *you*.
- **Visible copy speaks of the user, the agent and the page** (“Moved to Done”). Name the
  machinery, such as sending, storing or retrying, only where the user must act on it or
  could think their words were lost.
- **Name an update by its kind where the kind is known**: a comment, reply, choice or
  reaction. For several of mixed kinds, the page says *answers and comments*, or
  *answers* where room is short; guidance and code say *updates*. *Input* is a mass
  noun. What the agent owes on input whose kind isn't known is a *response*.
- **A label for an On list is in title case** (“Next On Me”, “On Claude”), while a phrase
  about what waits on the user keeps *me* in lower case (“Nothing waiting on me”). A
  waiting status names what it waits on. Prose about no particular agent writes
  `On <agent>`.

## Questions and tasks

The page's work is a question on the user (`src/leaf/log/questions.py`) or a task on the
agent (`src/leaf/records/tasks.py`). No word names both: to speak of them together, say
the On lists. `src/leaf/records/plans.py` owns the plan.

| Name | What it is | In each layer | Not |
|---|---|---|---|
| **Question** | What a widget or an agent's message asks the user, under a stable id; never a thread | `questions` | *obligation*, *item* |
| **Widget question** | A widget's question, declared by `awaits` | `widget:<id>`, `source.kind: "widget"`; the page uses the widget's own word | *widget decision* |
| **Message question** | A question an agent's message asks in words | `question` on a `comment` or `reply`, `message:<id>`, `--question` | |
| **Answer** | A question's current value, or the response that settles an update's task; no record of its own | `answer`; “Answered” | |
| **Task** | Work the agent owes, under the id of the event that opened it | `tasks`, `leaf task` | *obligation*, *to-do*, *owed update*, *item* |
| **Update's task** | A task opened by an update the user handed over | `source.kind: "update"`, `thread reply`; “Reply” on On *agent* | *owed update* |
| **Press on a page widget** | A user's action that answers a page widget's question; the task it opens ends with `done` rather than a reply | `answer.kind: "status"`, `task status`; “Answer” on On *agent* | *owed page action* |
| **Own task** | A task the agent opened itself, owed until it ends | `task`, `source.kind: "task"`, `task create`, `--task` | *promise*, *to-do*, *todo* |
| **Answers owed** | The answers the agent owes on its open update tasks, each with the command that gives it | `activity.answers` | *obligations* |
| **On list** | On Me, what waits on the user, or On *agent*, the agent's open tasks | `on_lists`, `on_user`, `on_agent`; “On Me”, “On Claude” | *queue*, *Tasks* |
| **Done items** | Ended questions and tasks, at the foot of the On view | `on_lists.done`; “Done” | |
| **Resend** | The task of an update a harness handed back; it waits for the user to send the update again | `reason: "handed_back"`; “Not answered”, “Send it again” | |
| **Plan** | The agent's outline of the page's work, arranging tasks and questions it doesn't own | `plan`, `task plan` | |
| **Step** | One entry of a plan: a heading, or the task or question it names; at depth 0 it is a goal | `steps`, `depth` | |
| **Tally** | How many of a region's questions each side has left to answer | `lf-tally`; “2 left to answer · 1 on Claude” | *progress indicator*, *counter* |
| **Deck** | Cards worked through one at a time, each with its questions | `lf-deck` | |

## Standing and the agent's line

`src/leaf/base/standing.py` owns where work stands and what each value means,
`src/leaf/records/activity.py` what the claim and the harness add, and
`records/thread/workflow.ts` the words on the page.

| Name | What it is | In each layer | Not |
|---|---|---|---|
| **Standing** | Where a piece of work stands: its next actor, state, reason and outcome | | |
| **Next actor** | Whose turn it is: the user's, the agent's or nobody's | `next_actor`; “Your turn”, “Waiting on me”, “Waiting on Claude” | *whose move* |
| **State** | `waiting`, `running`, `stalled`, `later`, `on_hold` or `ended`; a page that owes nothing reads `idle` | `state`; “On it”, “Still to do”, “Later”; On *agent*'s “Running”, “Stalled”, “Up next”, “On hold” | *lane*, *blocked*, *active*; *done* as a state |
| **Reason** | What the state leaves out: `terminal`, `handed_back`, `stopped`, `quiet` or `undelivered` | `reason`; “Waiting in the terminal”, “Not answered”, “Stopped”, “Gone quiet”, “Still queued” | *awaiting_user* |
| **Outcome** | How an ended item ended: `done`, `failed` or `dropped` | `outcome` | *withdrawn* |
| **Intervention** | What the page asks the user to do for the agent's session: answer its terminal, have it read what Leaf can't bring it, nudge it or reclaim the page | `activity.intervention`; “Not answering — nudge the terminal” | |
| **Start** | The agent's word that it has an item in hand, standing until it says otherwise | `start`, `started_by`, `task status … running`, `--running`; “On it” | |
| **Status line** | A start's text: what the agent says it is doing | `activity.detail`, `Workflow.detail`, `--text`; “Working” until there is one | *working status*, *status sentence*, *working line* |
| **Progress message** | An interim agent reply, which answers nothing | `ephemeral`, `--ephemeral`, `completed_by` | *progress line*, *progress reply*, *progress note* |
| **Working message** | The agent's current line in a thread, shown until an answer replaces it | `detail_seq` | |
| **Handover** | The agent's word that its turn's saved source is handed over, ending every earlier start | `handover`, `leaf wait` | *declaration*, *status* |

## Delivery

`src/leaf/agents/delivery.py` owns deliveries, pickups and acks,
`src/leaf/records/workflows.py` receipts, `src/leaf/session-lifetime.md` wakes and
nudges, and `src/leaf/agent-context.md` every path into an agent's context.

| Name | What it is | In each layer | Not |
|---|---|---|---|
| **Receipt** | What the page shows of how far an update has got; the update's workflow is the record behind it | `workflows`, `taken_in`, `counts.undelivered`; “Queued for Claude”, “Still queued for Claude”, “No agent; saved”, “Delivered”, “Starting the agent” on leaf.page | *delivery*, *seen*, *unseen* |
| **Delivery** | The envelope that hands an agent its pages' new updates, one batch a page | `leaf wait`, `leaf delivery read`, `<leaf-delivery>` | |
| **Pickup** | The record that updates reached the Codex queue, entered a turn or were given up; “Delivered” doesn't mean that work has begun | `pickup` (`queued`, `opened`, `failed`), `delivery_seq` | *receipt* |
| **Ack** | The confirmation that a whole delivery reached the agent's context | `ack`, `cursor`, `unacknowledged`, `leaf delivery ack`, `--no-ack` | *receipt*, *pending*, *unacked* |
| **Transport** | A route that hands a delivery into a turn: a hook, a watch, `leaf wait`, Codex's adapter or a host | | |
| **Adapter** | The detached process for one Codex session, which holds its wait and starts its turns | `agents/codex_adapter.py`, `leaf codex run` | |
| **Follower** | The process that follows a session's held pages for its hooks module | `hooks.cmd_pages`, `leaf hook --pages` | *carrier* |
| **Wake** | A line that starts a session's next turn between turns | `agents/wake.py` | |
| **Reminder** | A wake about what the ended turn left owed | | *idle wake* |
| **Nudge** | A message through the harness that wakes a session no watch follows | `input_wakes`; “nudge the terminal” | |

## Sessions and turns

`src/leaf/session-lifetime.md` owns claims, holds, presence and turns, and
`src/leaf/agent-context.md`, "Background forks", owns forks.

| Name | What it is | In each layer | Not |
|---|---|---|---|
| **Agent session** | One harness session of the agent, the identity behind its events and claims | `session`, `claim_session`, `session_name`, `session_alive` | |
| **Browser tab** | One tab's temporary interaction with a page: its focus, scroll and selection | `tab`, `page observations --tab`; “this tab” | *user session*, *browser session*, *view session*, *session* |
| **Claim** | A session's record that it holds a page | `page claim`, `page release`, `page close` | *connect* |
| **Hold** | A session holds a page while its live claim names the page | `page list` | *own* |
| **Presence** | Whether anyone is there to take input: `here`, `away` or `gone` | `activity.presence`; “Away”, “No agent; answers saved”, and “Page offline — ask Claude for it” once the server is gone too | |
| **Harness turn** | One turn of a session's harness, from its prompt to its end | `turn`, `live_turn` | |
| **Worker** | A helper the agent starts, which writes as the agent | `report`, `page report` | *background agent*, *delegate* |
| **Fork** | A background model call Leaf starts from a session's conversation: the turn-end check, or a line, summary or repair fork | | |

## Threads

`src/leaf/events.md` owns threads, anchors and messages, and `leaf thread --help`
documents each thread command.

| Name | What it is | In each layer | Not |
|---|---|---|---|
| **Thread** | One conversation, keyed by the id of the comment that opened it | `threads`, `leaf thread`; “Threads” | |
| **Message** | One comment or reply in a thread | `msgs` | *turn* |
| **Comment** | The message that opens a thread, from either side | `comment`, `thread create` | |
| **Reply** | A later message in a thread, from either side, answering or not | `reply`, `thread reply` | |
| **Reaction** | A comment or reply that is one emoji | `emoji`, `--emoji`; “Add reaction”, “Other responses” | *response* |
| **Anchor** | Where a thread stands on the page | `anchor`, `--quote`, `--element`, `--part`; “§ …” | *section*, for the element an anchor names |
| **Passage** | The text a comment points at, a list of segments (`src/leaf/validation.md`) | `quote`, `prefix`, `suffix`, `--quote` | |
| **Visual part** | A declared part of a picture that a comment can point at | `anchor.part`, `--part` | *visual* |
| **Resolution** | The closing in force on a thread, by either side or by a widget action that answers it | `resolve`, `Thread.resolved`, `--resolve`; “Resolve”, “Resolved” | *close*, *settle* |
| **Reopen** | Ending a thread's resolution, outright or by a further reply or the user's edit | `reopen`; “Reopen”, “Reply to reopen…” | *unresolve* |
| **Page comment** | A thread about the whole page | `anchor: null`; “Comment on the page”, “The page” | *general*, *page-level*, *unanchored* |
| **Detached thread** | A thread that claims no place on the page: a reply or revision detached it, or the words it quotes repeat | `anchor.detached`, `gone_element`, `--detach`; “Not on the page now”, “Not found” | |

## Page source and versions

`src/leaf/page-storage.md` owns a page's files and revisions, and `src/leaf/events.md`
the events that activate and stamp them. *Draft* names two concepts, each shown in its
own context.

| Name | What it is | In each layer | Not |
|---|---|---|---|
| **Saved source** | The author's working `index.html` and `page/` tree | `source` | *saved edits*, *mutable source*, *current draft*, *editable source* |
| **Activation** | Making changed, valid saved source live as the page's next revision | `activation`, `active.activated_at` | *publish*, *publication* |
| **Revision** | An activated source: immutable, numbered in order | `revision`, `--revision N`; “r8” | *version* |
| **Version** | A revision the agent stamped with the next public number | `version`, `page stamp`, `--version N`; “v4”, “Versions”, “v3 (last seen)” | *public version* |
| **Version note** | The agent's words stamping a version | `version_notes`, `page stamp --text` | *changelog*, *note* |
| **Draft** (source) | A revision the agent hasn't stamped as a version | `active.version: null`, `page export --draft`; “Showing Draft” | *latest edit* |
| **Last visit** | The newest draft the user saw before the live one | `last_visit`; “Your last visit”, “An earlier visit” | |
| **Ready** | A newer revision the live page holds while the user works, which Open latest takes | `latest.ready`; “v4 is ready”, or “A newer page is ready” for one with no number | *Draft is ready*, *new version available*, *update available* |
| **Draft** (comment) | Words the user wrote in a comment box and hasn't sent, kept with what they are about | `drafts`; “Draft”, “Drafts” | |

## Versions and identities

On their own, *version* and *revision* mean the page's. Name every other one with the
thing it belongs to, as in *Leaf version*. `src/leaf/layer-registry.md` owns the page
protocol and each record's format.

| Name | What it is | In each layer | Not |
|---|---|---|---|
| **Leaf version** | The commit a Leaf runs, or its install time | `layer.producer`, `leaf --version`; “Leaf version” | |
| **Runtime** | A digest of the browser files a Leaf ships | `Leaf-Runtime`, `data-lf-runtime-identity`; “Runtime” | |
| **Page protocol** | The number of the event log's schema, raised by hand | `$events.protocol`; “Protocol” | *protocol version* |
| **Record format** | The number of one kind of record's schema, beside a page's log | `format` | |
| **Event sequence** | An event's place in the page's log, counting from 1 | `seq`, `through_seq`, `page events --after` | |
| **Data version** | A digest of what the page's data sources hold | `data.version`, `Leaf-Data-Version` | |
| **Source revision** | A digest of one data source's value | `source_revision` | |
| **Layer identity** | A digest of the packages a page's layer composes | `layer.identity`, `Leaf-Layer`, `data-lf-layer` | *layer generation* |
| **Execution identity** | A digest of what a revision's document can load, part of the revision's address | `/revisions/<identity>/` | |
| **Executable digest** | A digest of what an open tab can't update without reloading, such as scripts | `active.executable`, `lf-executable` | |
| **Server incarnation** | One run of a page's server | `server_id`, `Leaf-Server` | |
| **Release** | One build of leaf.page | `release`, `Leaf-Release` | |

## The user's input

`src/leaf/events.md` owns events, admission and undo.

| Name | What it is | In each layer | Not |
|---|---|---|---|
| **Update** | One input the user sends the agent, of any kind; the agent's and a worker's writes aren't updates | `comment`, `reply`, `edit`, `action`, `Workflow.input` | *move*, *feedback*, *gesture*, an *input* |
| **Action** | A user's update through a widget | `action`, `verb` | *gesture* |
| **Report** | Widget state the agent or a worker writes, provisional until a stamped version settles it | `report`, `page report`; “Agent's change” | |
| **Gesture** | Pointer or key input, in the platform's sense | | |
| **In force** | An event that no undo, restating revision or version note has taken back (`events.InForce`) | `in_force` | *stands* |
| **Withdrawn** | An event the user's undo took back, which the log keeps | `withdrawn`; “Deleted”, “withdrawn”, and “undone” where Undo is refused | *taken back* |
| **Undo** | Withdrawing one of the user's events (`records/undo.ts`) | `undo`, `undoes`; “Undo” | |

## Pages, packages and layers

`src/leaf/page-storage.md` owns the page directory, and `src/leaf/layer-registry.md`
composition and the layer record.

| Name | What it is | In each layer | Not |
|---|---|---|---|
| **Page** | The document the user reads and acts on | `PAGE` | |
| **Page directory** | The directory holding a page's source, revisions, layer record, data, media and log | `PAGE` | |
| **Page listing** | The disposable record a serving page publishes for its neighbours (`base/page_listings.py`) | `page-listings/`, `LivePage`, `page list` | *row* |
| **Package** | One composable directory of declarations and their files; a unit of reuse, not a sandbox | `layer.packages`, `leaf package`, `--package` | |
| **Leaf layer** | One checked composition of the packages a page selects | `layer`, `page reference` | |
| **Registry entry** | One keyed record of a layer's registry: an element type's, or an idiom's under its CSS selector | | |

## Declarations and elements

The registry's `$keys` defines what a declaration can say. For a playground's controls
and previews, use the names in `packages/playground/instructions/author.md` ("What the
reader is deciding").

| Name | What it is | In each layer | Not |
|---|---|---|---|
| **Leaf element type** | One registered `lf-*` tag | | |
| **Element declaration** | The registry entry for one element type | | *widget entry* |
| **Leaf element** | One authored occurrence of a registered tag | | *instance* |
| **Widget** | A complete user-facing feature, such as a chart, authored as Leaf elements | `defineWidget` | |
| **Component** | A reusable part inside a widget, such as its legend | | |
| **Compound owner**, **member** | An element whose body holds declared direct members, and one that names the owners that may hold it | `owners` | *holder* |
| **Structural element** | A Leaf element with a declared role in reading structure | `reading-role` | |
| **Addressable element** | An authored element with an id that a user can target | | *item* |

## Authored reading structure

`skills/leaf/references/page-layout.md` owns Layouts, and `readings/passages.ts` the
page's own boxes.

| Name | What it is | In each layer | Not |
|---|---|---|---|
| **Page shell** | The body-level box that sizes the page after the chrome takes its space | | |
| **Page content** | `body` less Leaf's own elements, the root of authored content | `pageDocument`, `inPage` | |
| **Layout** | A shipped class that arranges the box it is on | `layout-column`, `layout-workspace` | |
| **Layout box** | A box carrying a page Layout; a box with no Layout of its own that holds one is its **Layout shell** | `layoutBox()`, `data-lf-layout-box`, `data-lf-layout-shell` | *content frame* |
| **Frame** | A box sized from outside it, such as `main` or a pane, which sets its children's width and trims their outer margins | `--lf-block-frame` | |
| **Text**, **spatial block** | How a block uses its frame's width: text keeps the reading measure, any other block takes what its frame allows | `--lf-wide`; `content`, `wide`, `available` | *surface* |
| **Flow** | A box whose blocks stand in the column's flow and share its room | `data-lf-flow` | |
| **Bounded block** | A block that keeps its own height and scrolls inside it | `bound`, `data-bound` | |
| **Workspace** | A page on `main.layout-workspace`, which keeps task regions together | | |
| **Full-height** | A workspace that exactly fills the window, where the window is large enough | `--lf-full-height` | |
| **View holder** | An element that shows one of its direct members at a time | `views`, `lf-tabs` | *view set*, *tab set* |
| **Page views** | The panels of a view holder directly in a `main` with no Layout, each with its own page Layout; not a floating panel's **view** | | |
| **Pane** | One reading region with an optional header, one body and an optional footer | | |
| **Reading region** | A stable place that navigation and reading-position recovery use | | |
| **Effective reading scroller** | The container that currently scrolls one reading region | | |
| **Sticky header** | A sticky box covering the top of its scroller | | |
| **Scroll behavior** | Whether a region's body scrolls on its own or its container scrolls it | `bounded`, `flow` | |

## Chrome and the floating panel

`panel/panel.ts` owns the floating panel and says what each of its parts does.

| Name | What it is | In each layer | Not |
|---|---|---|---|
| **Chrome** | What Leaf draws outside authored content | `.lf-chrome` | |
| **Surface** | One of Leaf's own boxes, over the page or inside it, where the user reads or writes | `data-lf-runtime` | |
| **Opening line** | The line over a page that says how to comment, until the user's first comment | `intro` in identifiers | *intro* in prose, *banner*, *tip* |
| **Floating panel** | The box over the page that holds Leaf's controls: its **row**, at the foot of the window, holds the comment field and the Leaf icon, and **folded**, as it rests, it is the Leaf icon alone, a **tab** at the window's right edge | `panel/panel.ts` | *Leaf panel* |
| **Leaf icon** | The control that opens the panel's views and shows the agent's state, a count and dots | `<lf-leaf-icon>`, `leaf` in identifiers | *the leaf*, *leaf button*, *leaf logo*, *trigger* |
| **Leaf's mark** | The drawing in `browser/icon.svg`, which the Leaf icon and the **tab icon** (the favicon) wear | | |
| **Leaf's icons** | The glyphs controls draw | `lib/icon-paths.ts` | |
| **Leaf menu** | The On view's first tab: the full status above the page's controls | “Menu” | *Page menu*, *the leaf's menu* |
| **View** | What opens above the panel's row: a thread, the On view (tabs Menu, On Me, On *agent* and Threads) or Versions | “Threads”, “Versions” | |
| **Comment box** | The box where the user writes a comment, reply or rewrite, wherever it stands | | *composer*, *bar*, *fab*, *response bar* |
| **Comment field** | The editor in every comment box, with its frame, shelf and Send | `CommentField` | |
| **Panel's comment field** | The comment field in the panel's row, for a page comment or the open thread's reply | | |
| **Anchored comment box** | The comment box beside selected words or the focused target; before the user writes, it **rests** there empty | `showBox`, `boxAnchor` in its own modules | |
| **Thread card** | A thread open beside its words | “Open in panel”, “Show on page” | |
| **Beacon** | The mark at the window's edge pointing to a comment box scrolled out of view | `writing-beacon.ts` | |
| **Details shelf** | The chrome container for the notes an element names through `aria-details` | | |
| **Layer stack** | Leaf's ordered record of the popovers and dialogs open over the page | `dom/layer-stack.ts` | |

## The margin and Page Map

`features/annotation-inventory.ts` holds the page's annotations and contributed actions,
and two views read it: the margin beside the page and the Page Map dialog.

| Name | What it is | In each layer | Not |
|---|---|---|---|
| **Annotation inventory** | Every annotation and contributed action on the page, each with the element it is about | | *Page Map* |
| **Page Map** | The searchable dialog listing the inventory | “Page Map” | |
| **Rail** | The strip right of `main` where margin rows sit without moving the column | | *gutter*, *navigation rail* |
| **Margin row** | A row of entries tied to one target, in the `rail`, as a `pin`, or `withheld` while no part of the target shows | `MarginRow` | *margin cluster*, *margin entry* |
| **Margin entry** | One ranked action, disclosure or status in a contribution | `MarginEntry` | |
| **Margin contribution** | One provider's registered bundle of margin content | `registerContribution` | |
| **Contributed control** | A margin entry a package adds, such as Accept | | |
| **Marker** | The dot that leads a margin row and shows its main status | `.lf-margin-marker` | |
| **Pin** | A margin row drawn over the page beside its target where the rail has no room; a **folded pin** shows its options toggle alone | `rowPlacement`, `data-lf-folded` | |
| **Margin lane** | The layer holding one scroller's margin rows | | |
| **Margin content** | Anything beside the prose: annotations, the reading map and notes | | |
| **Margin bars** | Bars beside the blocks the agent is working on, or that changed since the comparison's base | `features/margin-bars.ts` | |
| **Contents outline** | Navigation built from the page's headings; beside a column with room for it, for a user with a mouse, it is the **reading map** | `lf-toc` | |
| **Section marks** | What a contents row says of its section: On Me items, open threads and changes | | |

## Keyboard interactions

`browser/runtime/dom/keyboard/AGENTS.md` owns the rules for keys and Escape, and
`dom/page-modes.ts` the modes.

| Name | What it is | In each layer | Not |
|---|---|---|---|
| **Command** | A keyboard command with a stable dotted id; HTML's `commandfor` request is an **invoker command** | | |
| **Binding** | One key a key scope declares for a command; a word for code and package authors, not visible text | `routes` for a row's extra keys | |
| **Shortcut** | The whole key sequence a user presses, prefix included; the only word visible text uses | “Keyboard shortcuts” | |
| **Keyboard route** | Any keyboard path to an action, Tab to a native control included | | |
| **Key scope** | Commands an owner reports together, active around its elements or at a place in the lookup order | `data-lf-key-scope` | |
| **Command reference** | The searchable catalog of the commands that work where it was opened | `?`; “Keyboard shortcuts” | |
| **Mode** | What changes the meaning of the user's input until they leave it; the panel's chip names it in a word | `dom/page-modes.ts` | *stance* |
| **Design mode** | Input becomes design comments until the user exits | `l`, `about: "design"`; “Design” | *interface comment* |
| **Draw mode** | Pointer input becomes a drawing until the user exits | `w`; “Draw” | |
| **Changes** | The version comparison, until the user exits | `panel/change-walk.ts`; “Changes” | *Comparison mode* |
| **Select mode** | Shows addressable elements until the user picks one | `s`; “Select” | *target picker* |
| **Page search** | Filters or steps through text matches | `/` | |
| **Capture area** | The user picks an area of the window to attach as a picture | “Capture area” | *area capture* |
| **Go-to sequence** | The `g` keys, which paint hint codes on targets and go to the one whose code the user types | `g`; “Go to” | |
| **Annotation layer** | Everything Leaf draws over the page's content except the rail | `g H` | |
| **Walk** | Stepping in order through one kind of destination, such as On Me (`m`), threads (`t`) or changes (`h`) | | |
| **Travel** | One move to a place on the page: reveal, scroll, focus and history | `features/anchor-travel.ts` | |
| **Arrival** | Where travel lands the user: focus, caret, selection and scroll | `dom/arrival-plan.ts` | |
| **Navigation step** | The history entry a route adds once it lands | `records/history.ts` | |
| **Current location** | The destination the user is at, directly or through a control inside it; say *focus* only for the browser's state | | |
| **Current target** | The addressable element the user is at, whether focus is on it or on its margin row, note or thread card | `records/current-target.ts` | |
| **Escape step** | What one Escape closes | | *dismiss*, *unwind* |
| **Landing** | Where an Escape step leaves the user | | *focus restoration*, *floor* |
| **Focus ring** | The one ring on whatever takes the user's next press | `--lf-focus-ring` | |
| **Focus tiers** | The four cues for where the user is: Here, About this, Chosen and Elsewhere | `styles/tokens.css` | |
| **Key badge** | A keycap-shaped label for a binding or a hint code; a **binding badge** shows a command's current binding | | *keycap* |
| **Tooltip** | The label beside a control: its name, its keys and the fact it represents | `lib/tooltip.ts` | |
| **Preview** | The card that opens on a hovered link into the page or hovered commented words | `annotations/previews.ts` | |
| **Image viewer** | The dialog showing an image at full size | `records/media.ts`; “Image viewer” | *image preview* |
