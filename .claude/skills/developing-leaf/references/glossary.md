# Leaf glossary

The one name each concept has in Leaf's interface, CLI, code, tests and prose. Before
naming something, look for its row here. Each row is one line: the name, what it is, and
the words that name it in each layer (`code` in the event log, the served state, the CLI
or a module; “quoted” on the page). The module or reference named above a table owns the
concept's rules.

A concept with no row takes the name the web platform, UI design or software engineering
already has for it, such as a drawer, qualified where Leaf or the platform uses that word
for something else (the version picker). Use one word for one concept. Give it a row here
once current behavior gives it a stable identity.

Where an existing name disagrees with its row, rename it rather than adding an alias.
Change the row, then every layer, then prose, CLI help and visible copy. Search with
`rg --hidden`, and cover hand-written JavaScript in examples, page widgets, tests and
dev tools, and in Python `evaluate` strings.

## Reader-facing words

The user is talking with the agent on the page. Every visible string about the work has a
speaker, which its face shows (`base/voice.ts`):

| Voice | Face | Says |
|---|---|---|
| **Agent** | Regular upright | What the agent wrote (a message, a status line, a task's title), and a label that rests on a command it ran: “On it”, “Your turn”, “Still to do”, “Later”, “Waiting on CI”, “Answered”, and an own task's “Done”, “Failed” or “Dropped” |
| **Leaf** | Italic | What Leaf infers from the harness or the clock (“Queued for Claude”, “Not answered”, “Working” until the agent writes a status line), its notices and errors, unread counts, “Resolved”, and an empty field's prompt (“Reply…”, “Find…”) |
| **No one** | The interface's upright face | Names of controls, lists and threads, positions (“3 of 11”, or “3/11” between two arrows) and times. Beside the agent's words in one control, such as the comment field, they take Leaf's italic |

- **Leaf's phrases are a state or a past participle** (“Stopped”, “Delivered”). Leaf
  doesn't put words in the agent's mouth (“Got it”, “Working on it”) or narrate it from
  outside (“Claude is working”, “Waiting for Claude”). It names the agent only where the
  agent isn't acting (“Queued for Claude”, “Claude went quiet”).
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
- **A list is named for what it holds**: Questions, Tasks, Threads. Its name takes a
  capital and a singular verb (“Questions lists what waits on the user”), and one entry
  is “a question”. A status says whose turn a question or thread is (“Waiting on me”),
  or names what it waits on (“Waiting on CI”).

## Questions and tasks

The page's work is a question on the user (`server/records/questions.ts`) or a task on the
agent (`server/records/tasks.ts`, with goals in `server/records/goals.ts`). Together they are
questions and tasks, and the lists that show them are the work lists.

| Name | What it is | In each layer |
|---|---|---|
| **Question** | What a widget or an agent's message asks the user, under a stable id; never a thread | `questions` |
| **Widget question** | A widget's question, declared by `question`, the verb that answers it, on the page or in a message. The user's answer ends it, or a revision without the widget, or, in a message, the thread's resolution | `widget:<id>`, `source.kind: "widget"`; the page uses the widget's own word |
| **Message question** | A question an agent's message asks in words. The user's next message or reaction in its thread ends it, or the thread's resolution | `question` on a `comment` or `reply`, `message:<id>`, `--question` |
| **Answer** | What a question was answered with while the user's act stands, or the response that settles an update's task; no record of its own | `answer`; “Answered” |
| **Offer** | The choices a page lists with its question for another page to give as its answer, each one press, and the token naming their words (`server/records/choices.ts`) | `offer`, `choices`, `reading`, `AnswerQuestion`, `POST /api/answer` |
| **Task** | Work the agent owes, under the id of the event that opened it | `tasks`, `leaf task` |
| **Update's task** | A task to answer the user's update: a comment, a reply, a reaction, or a press that answers a widget's question or gives the agent work (`task: true`). The agent's reply ends it, whether or not the work is done, or `task status … done` where the update is a press on a page widget. Updates waiting in one thread share one task, under the newest's id, and an edit that answers no question opens none | `source.kind: "update"`, `thread reply`; “Reply” in Tasks |
| **Press on a page widget** | An update that answers a page widget's question or gives the agent work, a task of its own. A press on a widget in a message isn't one, since a reply answers it | `answer.kind: "status"`, `task status`; “Answer” in Tasks |
| **Own task** | A task the agent opened itself, for work that outlasts its reply to an update. Only the agent ends it | `task`, `source.kind: "task"`, `task create`, `--task` |
| **Answers owed** | The answers the agent owes on its open update tasks | `activity.answers` |
| **Quiet act** | A user's act through a widget that neither answers its question nor gives the agent work. It goes along with the next delivery | `isQuiet`, `sent: false` |
| **Work list** | Questions, what waits on the user, or Tasks, the agent's open tasks | `work_lists.questions`, `work_lists.tasks`; “Questions”, “Tasks” |
| **Done items** | Ended questions and tasks, each folded at the foot of its own list | `work_lists.done`; “Done” |
| **Resend** | The task of an update a harness handed back, for the user to send again | `reason: "delivery_failed"`; “Not answered”, “Send it again” |
| **Goal** | An own task that other records opened under | `parent_task`, `--parent`, `goal` |
| **Step** | A task or question under a goal | `steps` |
| **Plan** | Goals with their steps, as drawn | `lf-work-plan`; “Plan”, “Not in the plan” |
| **Tally** | How many of a region's questions each side has left to answer | `lf-tally`; “2 left to answer · 1 waiting on Claude” |
| **Deck** | Cards worked through one at a time, each with its questions | `lf-deck` |

## Work status and the agent's line

`server/records/work-status.ts` owns work status and what each value means,
`server/records/activity.ts` what the claim and the harness add, and
`records/thread/workflow.ts` the words on the page.

| Name | What it is | In each layer |
|---|---|---|
| **Work status** | The status of a piece of work: its next actor, state, reason and outcome | `WorkStatus` |
| **Next actor** | Whose turn it is: the user's, the agent's or nobody's | `next_actor`; “Your turn”, “Waiting on me”, “Waiting on Claude” |
| **State** | `waiting`, `running`, `stalled`, `later`, `on_hold` or `ended`; a page that owes nothing reads `idle` | `state`; “On it”, “Still to do”, “Later”, “Stopped”, “Waiting on CI” |
| **Reason** | What the state leaves out: `awaiting_user`, `refused`, `delivery_failed`, `stopped`, `quiet` or `undelivered` | `reason`; “Waiting for you in Claude”, “Refused in Claude”, “Not answered”, “Stopped”, “Claude went quiet”, “Still queued for Claude” |
| **Outcome** | How an ended item ended: `done`, `failed` or `dropped` | `outcome` |
| **Intervention** | What the page asks the user to do for the agent's session | `activity.intervention` (`nudge`, `reclaim`); “Won't wake Claude — ask in Claude” |
| **Start** | The agent's word that it has an item in hand | `start`, `started_by`, `task status … running`, `--running`; “On it” |
| **Status line** | A start's text: what the agent says it is doing | `activity.detail`, `Workflow.detail`, `--text`; “Working” until there is one |
| **Progress message** | An interim agent reply, which answers nothing | `progress`, `--progress`, `completed_by` |
| **Working message** | The agent's current line in a thread, shown until an answer replaces it, and marked “Ended” while that answer waits behind a notice | `detail_seq`; “Ended” |
| **Handoff** | The agent's word that it has finished with the source it saved | `handoff`, `leaf wait` |

## Delivery

`server/agents/delivery.ts` owns deliveries, delivery receipts and acks,
`server/records/workflows.ts` receipts, `server/agents/session-lifetime.md` wakes and
nudges, and `server/agents/agent-context.md` every path into an agent's context.

| Name | What it is | In each layer |
|---|---|---|
| **Receipt** | What the page shows of how far an update has got | `workflows`, `delivered`, `counts.undelivered`; “Waiting to send”, “Queued for Claude”, “Still queued for Claude”, “Saved — ask in Claude”, “No agent”, “Delivered”, “Starting the agent” on leaf.page; one or two ticks on a pick |
| **Delivery** | The updates handed to an agent under one id, one batch a page | `leaf wait`, `leaf delivery read`, `<leaf-delivery>` |
| **Delivery receipt** | The record that updates reached the Codex queue, entered a turn or were given up | `delivery` (`queued`, `opened`, `failed`), `delivery_seq` |
| **Ack** | The confirmation that a whole delivery reached the agent's context | `ack`, `cursor`, `unacknowledged`, `leaf delivery ack`, `--no-ack` |
| **Transport** | A route that hands a delivery into a turn: a hook, a watch, `leaf wait`, Codex's adapter or a host | |
| **Adapter** | The detached process that carries updates into one Codex session's later turns | `agents/codex-adapter.ts`, `leaf codex run` |
| **Follower** | What follows a session's held pages for its hooks module | `cmdPages`, `leaf hook --pages` |
| **Session's process** | The one process that serves a session's pages and runs its follower and watch (`server/pages/session-process.ts`) | `leaf server _session` |
| **Wake** | A line that starts a session's next turn between turns | `agents/wake.ts` |
| **Reminder** | A wake about what the ended turn left owed | |
| **Nudge** | A message through the harness that wakes a session no watch follows | `input_wakes` |

## Sessions and turns

`server/agents/session-lifetime.md` owns claims, holds, presence and turns, and
`server/agents/agent-context.md`, "Background forks", owns forks.

| Name | What it is | In each layer |
|---|---|---|
| **Agent session** | One harness session of the agent | `session`, `claim_session`, `session_name`, `session_alive` |
| **Browser tab** | One tab's temporary interaction with a page: its focus, scroll and selection | `tab`, `page observations --tab`; “this tab” |
| **Claim** | A session's record that it holds a page | `page claim`, `page release`, `page close` |
| **Hold** | A session holds a page while its live claim names the page | `page list` |
| **Presence** | Whether anyone is there to take input: `here`, `away` or `gone` | `activity.presence`; “Away”, “No agent”, and “Page offline — ask Claude to bring it back” once the server is gone too, or “Page offline — check your connection” on a page from another machine |
| **Harness turn** | One turn of a session's harness | `turn`, `live_turn` |
| **Step** | What the harness shows the session doing now, on whichever of its pages: at work, at work in the background, or at a dialog in its own window | `activity.step` (`working`, `background`, `awaiting_user`); “Working”, “Waiting for you in Claude” |
| **Worker** | A helper the agent starts | |
| **Fork** | A background model call Leaf starts from a session's conversation: the turn-end check, or a line, summary or repair fork | |

## Threads

`server/records/events.md` owns threads, anchors and messages, and `leaf thread --help`
documents each thread command.

| Name | What it is | In each layer |
|---|---|---|
| **Thread** | One conversation, keyed by the id of the comment that opened it | `threads`, `leaf thread`; “Threads” |
| **Message** | One comment or reply in a thread | `msgs` |
| **Comment** | The message that opens a thread, from either side | `comment`, `thread create` |
| **Reply** | A later message in a thread, from either side | `reply`, `thread reply` |
| **Options** | What a box offers beside its words, behind a ⋯ before Send; the comment box's are its *other responses* | `records/field-options.ts`; “Options”, “Other responses” |
| **Options menu** | A quiet ⋯ on a widget's own line and the box of seldom-needed controls it opens | `optionsMenu` (`shared/controls.ts`), named for what it sets; “Image options”, “Sidebar options” |
| **Reaction** | A comment or reply that is one emoji | `emoji`, `--emoji`; “Add reaction”, “Other responses” |
| **Anchor** | Where a thread stands on the page: an element, one of its visual parts, or a passage | `anchor`, `--quote`, `--element`, `--part`; “§ …” |
| **Passage** | The text a comment points at, a list of segments (`server/source/validation.md`) | `quote`, `prefix`, `suffix`, `--quote` |
| **Visual part** | A declared part of a picture that a comment can point at | `anchor.part`, `--part`, which also takes a data item's key |
| **Resolution** | The closing in force on a thread | `resolve`, `Thread.resolved`, `--resolve`; “Resolve”, “Resolved” |
| **Reopen** | Ending a thread's resolution | `reopen`; “Reopen”, “Reply to reopen…” |
| **Page comment** | A thread about the whole page | `anchor: null`; “Comment on the page”, “The page” |
| **Detached thread** | A thread that claims no place on the page | `anchor.detached`, `gone_element`, `--detach`; “Not on the page now” |

## Page source and versions

`server/storage/page-storage.md` owns a page's files and revisions, and `server/records/events.md`
the events that activate and publish them.

| Name | What it is | In each layer |
|---|---|---|
| **Saved source** | The author's working `index.html` and `page/` tree | `source` |
| **Activation** | Making saved source live as the page's next revision | `activation`, `active.activated_at` |
| **Revision** | An activated source, numbered in order | `revision`, `--revision N`; “r8” |
| **Page history** | Every passage of every revision, where a passage is a whole block of the page, numbered for as long as it lasts (`server/source/page-history.ts`) | `GET /api/history`, `historyAtom` |
| **Version** | A revision the agent published with the next public number | `version`, `page publish`, `--version N`; “v4”, “Versions”, “v3 (last seen)” |
| **Version note** | The agent's words publishing a version | `version_notes`, `page publish --text` |
| **Unpublished** (source) | A revision the agent hasn't published as a version | `active.version: null`; “Current”, “Current · edited since v1” and, on an older one, “Edited since v1” or “Unnumbered” |
| **Last visit** | The newest unpublished revision the user saw before the live one | `last_visit`; “Your last visit”, “An earlier visit” |
| **Ready** | A newer revision the live page holds while the user works, which Open latest takes | `latest.ready`; “v4 is ready”, or “A newer page is ready” for one with no number |
| **Draft** (comment) | Words the user wrote in a comment box and hasn't sent, kept with what they are about | `drafts`; “Draft”, “Drafts” |

## Versions and identities

On their own, *version* and *revision* mean the page's. Name every other one with the
thing it belongs to, as in *Leaf version*. `server/source/layer-registry.md` owns the page
protocol.

| Name | What it is | In each layer |
|---|---|---|
| **Leaf version** | The commit a Leaf runs, or its install time | `layer.producer`, `leaf --version`; “Leaf version” |
| **Runtime** | A digest of the browser files a Leaf ships | `Leaf-Runtime`, `data-lf-runtime-identity`; “Runtime” |
| **Page protocol** | The semantic version of what a page saves | `$events.protocol`; “Protocol” |
| **Event sequence** | An event's place in the page's log | `seq`, `through_seq`, `page events --after` |
| **Data version** | A digest of what the page's data sources hold | `data.version`, `Leaf-Data-Version` |
| **Source revision** | A digest of one data source's value | `source_revision` |
| **Layer identity** | A digest of the packages a page's layer composes | `layer.identity`, `Leaf-Layer`, `data-lf-layer` |
| **Execution identity** | A digest of what a revision's document can load | `/revisions/<identity>/` |
| **Reload digest** | A digest of what an open tab can't update without reloading, such as scripts | `active.reload_digest`, `lf-reload-digest` |
| **Server instance** | One run of a page's server | `server_id`, `Leaf-Server` |
| **Release** | One build of leaf.page | `release`, `Leaf-Release` |

## The user's input

`server/records/events.md` owns events, admission and undo.

| Name | What it is | In each layer |
|---|---|---|
| **Update** | One input the user sends the agent, of any kind | `comment`, `reply`, `edit`, `action`, `Workflow.input` |
| **Action** | A user's update through a widget | `action`, `verb` |
| **Gesture** | Pointer or key input, in the platform's sense | |
| **In force** | An event that no undo or invalidating revision has taken back (`threads.InForce`) | `in_force` |
| **Withdrawn** | An event the user's undo took back | `withdrawn`; “Deleted”, “withdrawn”, and “undone” where Undo is refused |
| **Undo** | Withdrawing one of the user's events (`records/undo.ts`) | `undo`, `undoes`; “Undo” |

## Pages, packages and layers

`server/storage/page-storage.md` owns the page directory, and `server/source/layer-registry.md`
composition and the layer record.

| Name | What it is | In each layer |
|---|---|---|
| **Page** | The document the user reads and acts on | `PAGE` |
| **Page directory** | The directory holding a page's files | `PAGE` |
| **Page listing** | The record a serving page publishes for its neighbors (`serving/listing-publisher.ts`) | `page-listings/`, `LivePage`, `page list` |
| **Package** | One composable directory of declarations and their files; a unit of reuse, not a sandbox | `layer.packages`, `leaf package`, `--package` |
| **Leaf layer** | One checked composition of the packages a page selects | `layer`, `page reference` |
| **Registry entry** | One keyed record of a layer's registry: an element type's, or an idiom's under its CSS selector | |

## Declarations and elements

The registry's `$keys` defines what a declaration can say. For a playground's controls
and previews, use the names in `packages/playground/instructions/author.md`.

| Name | What it is | In each layer |
|---|---|---|
| **Leaf element type** | One registered `lf-*` tag | |
| **Element declaration** | The registry entry for one element type | |
| **Leaf element** | One authored occurrence of a registered tag | |
| **Widget** | A complete user-facing feature, such as a chart, authored as Leaf elements | `WidgetComponent` |
| **Component** | A reusable part inside a widget, such as its legend | |
| **Compound owner**, **member** | An element whose body holds declared direct members, and one that names the owners that may hold it | `owners` |
| **Structural element** | A Leaf element with a declared role in reading structure | `reading-role` |
| **Addressable element** | An authored element with an id that a user can target | |

## Authored reading structure

`skills/leaf/references/page-layout.md` owns Layouts, and `readings/passages.ts` the
page's own boxes.

| Name | What it is | In each layer |
|---|---|---|
| **Page shell** | The `body` box, whose width sizes the page | `lf-shell` |
| **Page content** | `body` less Leaf's own elements, the root of authored content | `pageDocument`, `inPage` |
| **Layout** | A shipped class that arranges the box it is on | `layout-column`, `layout-workspace` |
| **Layout box** | A box carrying a page Layout; a box with no Layout of its own that holds one is its **Layout shell** | `layoutBox()`, `data-lf-layout-box`, `data-lf-layout-shell` |
| **Frame** | A box sized from outside it, such as `main` or a pane, which sets its children's width | `--lf-block-frame` |
| **Text**, **spatial block** | How a block uses its frame's width: text keeps the reading measure, any other block takes what its frame allows | `--lf-wide`; `content`, `wide`, `available`; `--lf-natural-width`, the width past which a block has nothing more to draw |
| **Flow** | A box whose blocks stand in the column's flow and share its room | `data-lf-flow` |
| **Scrollable block** | A block that keeps its own height and scrolls inside it | `scrollable`, `data-scrollable`, `data-lf-scrollable`, `--lf-scroll-height` |
| **Workspace** | A page on `main.layout-workspace` | |
| **Full-height** | A workspace that exactly fills the window | `--lf-full-height` |
| **View switcher** | An element that shows one of its direct members at a time | `views`, `lf-tabs` |
| **Top-level views** | The panels of a view switcher directly in a `main` with no Layout, each with its own page Layout; not a floating panel's **view** | `data-lf-top-level-views` |
| **Pane** | One reading region with an optional header, one body and an optional footer | |
| **Reading region** | A stable place that navigation and reading-position recovery use | |
| **Effective reading scroller** | The container that currently scrolls one reading region | |
| **Sticky header** | A sticky box covering the top of its scroller | |
| **Scroll behavior** | Whether a region's body scrolls on its own or its container scrolls it | `bounded`, `flow` |

## Chrome and the floating panel

`panel/panel.ts` owns the floating panel and says what each of its parts does.

| Name | What it is | In each layer |
|---|---|---|
| **Chrome** | What Leaf draws outside authored content | `.lf-chrome` |
| **Surface** | One of Leaf's own boxes, over the page or inside it, where the user reads or writes | `data-lf-runtime` |
| **Floating panel** | The box floating at the foot of the window, or at a phone's top for a thread about something low in it: its **row** holds the comment field and the icon, and collapsed it is the icon alone | `panel/panel.ts`; “Collapse panel”, “Expand panel”, “Widen panel”, “Narrow panel” |
| **Icon** | The square control in the window's corner, alone or at the end of the panel's row. It opens Threads, puts the panel's views away, and shows the agent's state, a count and dots | `<lf-icon>`, `icon` in identifiers |
| **Leaf's mark** | The drawing in `browser/icon.svg`, which the icon and the **tab icon** (the favicon) wear | |
| **Symbol** | The drawing on a control | `lib/symbols.ts` |
| **Leaf menu** | The tabbed view's first tab: the full status, the **tools** (the bar of presses that mark up the page), and the page's other controls | “Menu”; “Comment”, “Select”, “Draw”, “Design”, “Capture” (`TOOLS`, `panel/menu.ts`) |
| **View** | What opens above the panel's row: a thread, the tabbed view (tabs Menu, Questions, Tasks and Threads) or Versions | “Threads”, “Versions” |
| **Page views** | The window of ways to look at the page as a whole, a tab for each, opened from About this page; not a floating panel's **view** | `panel/page-views/dialog.ts` (`VIEWS`); “This page”, “Views” |
| **Place** | The page view that shows the page in miniature, with the life of each part beside it | `panel/page-views/place.ts`; “Place” |
| **Part** (of the page) | In Place, an element the author named with an id, a block in none, or a table's row, with its **story**: each rewrite, and what the user said of it | `PlacePart` |
| **Time** | The page view of its life as work between the user and the agent, along a line | “Time”; `PageTime`, `panel/page-views/time.ts` |
| **Sitting** | A run of the user's acts, the agent's answers and time the page was on screen, with no pause of 30 minutes | “3 h in 7 sittings”; `time-history.ts` |
| **Strand** | One act of the user's, or one task the agent opened, with all that came of it | `Strand` |
| **Stretch on screen** | A time the page was in front of somebody, whoever it was | `on_screen`; `away` for the time between |
| **Halt** | A time the agent could not be at work on a strand, and why | “Waited for you in Claude”, “Out of quota”, “Turn failed”, “Stopped”, “No agent”; `Halt` in `trace-reading.ts` |
| **Life** | The page view that shows every passage through all the page's revisions: a **column** for each revision and in it a **stripe** for each passage, with what the user said or chose in one place, its **remarks**, as one **mark** | `panel/page-views/life.ts`; “Life” |
| **Wording** | What a passage said from one revision until it was next rewritten | `PassageLife.wordings` |
| **Unseen** | The page view of what has never been on the user's screen, and what was rewritten after it had been. It says “on your screen”, never “read” | “Unseen”; `PageUnseen`, `panel/page-views/unseen.ts` |
| **Mark** (in Unseen) | A passage, a table's row, or all that one closed box hides, as `new`, `changed` or `seen` | “Never on your screen”, “Rewritten since”, “On your screen for 4 min”; `Mark` in `unseen-history.ts` |
| **Playback** | The page view that draws the last half minute again, over a **strip** of what the user and Leaf did, here and in the file it downloads | “Playback”; `PagePlayback`, `panel/page-views/playback.ts` |
| **Recording** | What Playback plays: the last half minute of what the page drew, kept in its tab. In `packages/playwright`, a trace | `Recording`, `recorderAtom` in `host/recorder.ts` |
| **Comment box** | The box where the user writes a comment, reply or rewrite, wherever it stands | |
| **Comment field** | The editor in every comment box, with its frame, shelf and Send | `CommentField` |
| **Panel's comment field** | The comment field in the panel's row, for a page comment or the open thread's reply | |
| **Anchored comment box** | The comment box beside selected words or an addressed target | `CommentBox`, `boxAnchor` in its own modules |
| **Thread card** | A thread open beside its words | “Open in panel”, “Show on page” |
| **Writing beacon** | The pill at the window's edge pointing to a comment box scrolled out of view | `writing-beacon.ts` |
| **Details host** | The chrome container for the notes an element names through `aria-details` | `aria-details-host.ts` |
| **Inspector** | Effect UI's list of what ran on the page and what caused it, in a frame at the window's upper right, from the press in About this page that turns it on | `host/inspector.ts`; “Turn on inspector”, “Turn off inspector” |
| **Layer stack** | Leaf's ordered record of the popovers and dialogs open over the page | `dom/layer-stack.ts` |

## The margin and Page Map

`features/annotation-inventory.ts` holds the page's annotations and contributed actions,
and two views read it: the margin beside the page and the Page Map dialog.

| Name | What it is | In each layer |
|---|---|---|
| **Annotation inventory** | Every annotation and contributed action on the page, each with the element it is about | |
| **Page Map** | The searchable dialog listing the inventory | “Page Map” |
| **Rail** | The strip right of `main` where margin rows sit | |
| **Margin row** | A row of entries tied to one target, in the `rail`, as a `pin`, or `withheld` while no part of the target shows | `MarginRow` |
| **Margin entry** | One ranked action, disclosure or status in a contribution | `ContributionEntry` |
| **Margin contribution** | One provider's registered bundle of margin content | `registerContribution` |
| **Contributed control** | A margin entry a widget adds, such as Accept | |
| **Marker** | The dot that leads a margin row and shows its main status | `.lf-margin-marker` |
| **Pin** | A margin row drawn over the page beside its target where the rail has no room; a **folded pin** shows its options toggle alone | `rowPlacement`, `data-lf-folded` |
| **Margin lane** | The layer holding one scroller's margin rows | |
| **Margin content** | Anything beside the prose: annotations, the reading map and notes | |
| **Margin bars** | Bars beside a question waiting on the user, the blocks the agent is working on, and those that changed since the comparison's base | `features/margin-bars.ts` |
| **Contents outline** | Navigation built from the page's headings; under a mouse, beside a column with room for it, it is the **reading map** | `lf-toc` |
| **Section marks** | What a contents row says of its section: questions, open threads and changes | |

## Keyboard interactions

`browser/runtime/dom/keyboard/AGENTS.md` owns the rules for keys and Escape, and
`dom/page-modes.ts` the modes.

| Name | What it is | In each layer |
|---|---|---|
| **Command** | A keyboard command with a stable dotted id; HTML's `commandfor` request is an **invoker command** | |
| **Binding** | One key a key scope declares for a command | `keys` on a command's row |
| **Shortcut** | The whole key sequence a user presses, prefix included; the only word visible text uses | |
| **Keyboard route** | Any keyboard path to an action, Tab to a native control included | |
| **Key scope** | Commands an owner reports together, active around its elements or at a place in the lookup order | `data-lf-key-scope` |
| **Command reference** | The searchable catalog of the commands that work where it was opened | `?`; “Keyboard shortcuts” |
| **Mode** | What changes the meaning of the user's input until they leave it; the panel's chip names it | |
| **Design mode** | Input becomes design comments | `l`, `about: "design"`; “Design” |
| **Draw mode** | Pointer input becomes a drawing | `w`; “Draw” |
| **Changes** | The version comparison | `panel/page-walk-keys.ts`; “Changes” |
| **Select mode** | Shows addressable elements until the user picks one | `s`; “Select” |
| **Long-press target** | The picture, or the part of a chart or drawing, that a finger last held, which the panel's field offers to comment on | `longPressTarget`; “Comment on …” |
| **Page search** | Filters or steps through text matches | `/` |
| **Capture area** | The user picks an area of the window to attach as a picture | “Capture area” |
| **Go-to sequence** | The `g` keys, which paint hint codes on targets and go to the one whose code the user types | `g`; “Go to” |
| **Annotation layer** | Everything Leaf draws over the page's content except the rail | `g H` |
| **Walk** | Stepping in order through one kind of destination, such as Questions (`q`), threads (`t`) or changes (`h`) | `records/walks.ts` |
| **Stop** | One destination of a walk | `Stop` |
| **Unread dot** | Marks a thread that holds a reply the user hasn't read | `.lf-unread-dot`, `isNews` |
| **Halo** | The pale light on a thread, task or session the agent is at work in, round a walk's pip and under the unread dot elsewhere | `.lf-halo`, `.lf-stop-halo`, the `activity` symbol |
| **Pips** | The strip at the start of the panel's field that shows a walk's stops, one mark each | `records/walk-pips.ts` |
| **Travel** | One move to a place on the page: reveal, scroll, focus and history | `features/anchor-travel.ts` |
| **Arrival** | Where travel lands the user: focus, caret, selection and scroll | `dom/arrival-plan.ts` |
| **Navigation step** | The history entry a route adds once it lands | `records/history.ts` |
| **Current location** | The destination the user is at, directly or through a control inside it. *Focus* is the browser's own state | `onLocationChange`, `isLocationWithin` |
| **Current target** | The addressable element the user is at, whether focus is on it or on its margin row, note or thread card | `records/current-target.ts` |
| **Escape step** | What one Escape closes | |
| **Landing** | Where an Escape step leaves the user | |
| **Focus ring** | The one ring on whatever takes the user's next press | `--lf-focus-ring` |
| **Focus tiers** | The four cues for where the user is: Here, About this, Chosen and Elsewhere | `styles/tokens.css` |
| **Key badge** | A keycap-shaped label for a binding or a hint code; a **binding badge** shows a command's current binding | |
| **Tooltip** | The label beside a control: its name, its keys and the fact it represents | `lib/tooltip.ts` |
| **Preview** | The card that opens on a hovered link into the page or hovered commented words | `annotations/previews.ts` |
| **Image viewer** | The dialog showing an image at full size | `records/media.ts`; “Image viewer” |
