# Events and threads

A page's log, `events.jsonl`, is append-only. This file says what each event in it means
to code that didn't write it: who may write it, what it changes, and when it stops
counting. The schema of each kind's record is `$events.kinds` in
`../../browser/runtime/kernel-registry.json`, which the site's [Data
structures](https://leaf.page/data-structures/#events) page shows field by field.
`leaf thread --help` documents each `leaf thread` command, and
`../../skills/leaf/references/threads.md` says when an agent uses one.

Every event carries `id`, `ts`, `author`, `kind`, `seq` (its line number in the log) and
`attention` ("Authorship and attention"). An event about a document also carries the
`revision` it was made on, and an agent's event posted from a harness session carries
that session's `agent` and `session`. An `id` is an opaque string, matched whole. For a
user event carrying an `attempt`, both the browser and admission take the last sixteen
characters of `attempt` (`../../browser/runtime/shared/event-id.ts`), so the event keeps
one id from the gesture through admission; otherwise admission mints eight hex characters
unique within the page's log. Either way an id names an event only together with its page.

A line that isn't JSON is what a crash left of an append whose sender saw it fail, so
every reading skips it.

## Event kinds

Said in threads:

- <a id="kind-comment"></a>**`comment`**, by the user or the agent, opens a thread,
  which is keyed by the comment's id. `about: "design"` marks a comment on how the page
  looks, made in Design mode. `holds` names the widget the comment is anchored to, when
  the user chose there to put the widget on hold until the thread closes.
- <a id="kind-reply"></a>**`reply`**, by the user or the agent, is a message in the
  thread of its `parent`. An agent's answer names the input it answers in `responds`
  ("Turns"). It may also open a task (`task`) or move the thread (`anchor`).
- <a id="kind-edit"></a>**`edit`**, by the author of the message it names, replaces that
  message's words ("Messages").
- <a id="kind-thread_title"></a>**`thread_title`**, by the agent or by the page's server
  for it (`../agents/thread-titles.ts`), names a thread. The latest title stands.
- <a id="kind-summary"></a>**`summary`**, by the agent, folds a range of a thread's
  messages under a few words ("Messages").
- <a id="kind-resolve"></a>**`resolve`** and <a id="kind-reopen"></a>**`reopen`**, by
  the user or the agent, close and open a thread ("Turns").

Done by the user on the page:

- <a id="kind-action"></a>**`action`** changes the document through a widget
  ("Admission").
- <a id="kind-undo"></a>**`undo`** withdraws one of the user's own events ("Undo").
- <a id="kind-read"></a>**`read`** and <a id="kind-seen"></a>**`seen`** record what the
  user has been shown ("Read state").

Done by the agent:

- <a id="kind-task"></a>**`task`** opens a task the agent owes of its own accord, on a
  thread, a widget, another element or the page. A reply carrying `task` opens one on
  its thread, under the reply's id. Either may open directly in `running` (starting work
  with an optional `detail` line and `turn`), `waiting`, `later`, or `on_hold`. `blocks`
  lists the questions to keep out of Questions, the list of what waits on the user,
  until the task ends. `parent_task`, here or on a message of the agent's, names
  the task that the record it opens is a step of.
- <a id="kind-task_status"></a>**`task_status`** changes the state of an open task the
  agent opened itself (`running`, `waiting`, `later`, `on_hold`), or ends it (`done`,
  `failed`, `dropped`), with an optional `detail` line. `state: "running"` puts an own
  task or an update the agent owes in hand (with `turn`), as a progress message carrying
  `start` also does ("Messages"); any other status ends the start on the task. With
  `state: "done"` it can instead settle the user's press on a page widget, which no
  reply can. `../agents/session-lifetime.md`, "Workflows and tasks", says when a start
  ends.
- <a id="kind-handoff"></a>**`handoff`** says that the agent has finished with the
  source it saved so far, so that Leaf may check it and show the user what is wrong with
  it. It also ends every earlier start. `leaf wait` writes it as a session starts to
  wait, and the website's host as a turn ends.
- <a id="kind-version"></a>**`version`** stamps a revision with a version number and
  note.

Recorded by Leaf itself, as author `page`:

- <a id="kind-activation"></a>**`activation`** puts a saved source live as the page's
  next revision ("Revisions").
- <a id="kind-delivery"></a>**`delivery`** names events and says how far a delivery, one
  batch of input for the agent, carried them. `queued` means Codex's queue took them, or
  the website's host did, and they wait there for a turn to read them, `opened` that
  they were handed into the context of the turn it names, and `failed` that the harness
  gave up on them. An `opened` `delivery` event with `reminder` reminds the session of
  work it owes, which may be a task of the agent's own (`reminded` in
  `../agents/delivery.ts`). Recording the `delivery` event an event already has appends
  nothing, except a reminder, so recovery may repeat a `delivery` event. A `delivery`
  event never means that work has begun.
- <a id="kind-ack"></a>**`ack`** confirms that the agent's side has everything in the
  log through seq `through`. The greatest `through` is the acknowledgement cursor, which
  never goes back.
- <a id="kind-error"></a>**`error`** is a failure the page's runtime reported in front
  of the user.
- <a id="kind-render"></a>**`render`** holds what the server's render check newly found
  in a revision the agent handed over (`../serving/handoff.ts`).

## Anchors

An `anchor` says where on the page a thread stands. On authored words it is an `element`
and a `quote`, with the words on either side as `prefix` and `suffix` to tell identical
passages apart. An empty side says that the passage meets the edge of its text there,
such as a widget's boundary. An omitted side says nothing, so a quote without context
resolves only where the page holds it once. A browser always writes both sides. An
agent's command writes them only where Leaf's reading of the file finds the quote once.
`../source/validation.md`, "Passages", says how a quote is found and where the thread
stands when it isn't.

A selection over hidden words, such as a drag down a filtered list, holds no one passage
of the page. Its `quote` is the words the user selected, without the hidden ones, and
`passages` holds an anchor for each run of them, such as each row. A newline as a side
there says that the run meets the edge of its block. The thread stands on every run the
page still holds.

An anchor on something other than authored words uses other fields:

- **`item`** is the key of one item a widget draws from data, within its element, and
  `source` the external input it came from
  (`browser/runtime/records/projection/data.ts`). When the source's value is replaced:
  - an anchor with an `identity`, a subject the widget says persists across
    replacements, follows that subject, and its `source_revision` says which value the
    user saw;
  - an anchor whose `item` says what the item showed, as a diff line's holds the line's
    words, is on earlier data once no item has that key;
  - any other anchor on a source holds `value`, a digest of the data the item showed,
    and the page marks the comment as being on earlier data once the item at that key
    shows another value;
  - an anchor on an item that came from no source has neither, and follows its key.
- **`from`** and `item` are the first and last items of a selection across several,
  such as a drag over a diff's lines.
- **`part`** names a declared part of a picture.
- **`shown`** is what the user saw, which the browser records for the agent. It
  identifies nothing: the thread stands by the fields above. Its fields are read as the
  user begins the comment, the words cut at 500 characters. `label` is what the page
  calls an item or part, such as “The copper box”, which their comment box shows.
  On a picture it is its caption, then its own name where the caption is over several,
  or its own name alone.
  On a whole widget it is the name of the control, cell or words they pressed in what
  the widget drew, cut at 60 characters, with its place where others say the same, as
  `Drop here · button 3 of 28`. `excerpt` is an item's words, where they quoted none, or
  the words they selected inside an open shadow tree, as drawn, where `quote` holds all
  the tree stands for, as a typeset formula's LaTeX. An item's words leave out hidden
  ones and what a widget inside draws, and are left off where the user can edit them in
  place. On a photo, canvas or video, `excerpt` ends with where they pressed, in its own
  pixels from its top left corner, as `Pressed at (412, 88) of 1200 × 800 on revision
  3`. A draft returned to keeps `shown`, so it can be older than the event's `revision`
  and the `source_revision` beside it.
- **`name`** says what inside `element` the user pressed. In a design comment it is the
  accessible name of a control, region or picture. In any other it describes a mark that
  has no id, by its words, `title` or `data-` values and, where those don't tell it
  from the element's other marks of its tag, its place among them, as
  `circle 14 of 62`, as the page stood then. It doesn't identify the target, so unless
  the target has an id of its own or a quote places it, the comment is on the whole
  `element`. What a user has typed into a native input or `textarea` never goes into a
  `name` or a quote.
- **`detached: true`** keeps the words of a selection that the browser couldn't tell
  from an identical passage, and claims no place for them.

Admission can't redraw the page, so it stores the browser's quotes, drawings and
`viewing` (below) without checking them against it. It checks what the files settle:
that a named part or held widget exists, and that the element binds `source`. An older
`source_revision` is accepted, since the source may have moved on while the user wrote.

The opening comment keeps its anchor for good, as the record of what the thread is
about. The thread's current place is the anchor of the latest reply that carries one, or
where the latest revision to move it left it ("Revisions"), whichever came last
(`buildThreads` in `threads.ts`). A page showing an earlier revision, as while the user
types, shows each thread where it stood on that one (`anchorAt`). A thread can still
name an element that a later revision removed, since each message records what its
anchor's element was ("Admission").

A comment with nothing selected is about the whole page and has no anchor. It carries
`viewing`, the ids of the elements around the words and pictures on the user's screen in
page order, so that on a page showing one section at a time the agent can tell which one
"this" meant. The thread still belongs to the whole page.

A comment may carry a freehand `drawing`, with or without words. Its strokes are in the
coordinates of the anchor's element, or of a picture inside it that `drawing.frame`
names by structural path. Adding or removing a sibling of that picture detaches the
drawing rather than moving it to another
(`browser/runtime/annotations/composing/drawing-record.ts`).
Its `facts.markup` is a digest of the source of the anchor's element on the revision it
was drawn on, layout white space aside, and of the files that source names. Its ink shows on
each revision that writes the element the same way with the same files, wherever the
element stands there.

## Revisions

A revision is live from the moment the log holds the event that names it in its
`activation` field, and the last such event is the live page: no file says so as well.
The event is the `version` or reply that brought the revision, or else an `activation`,
which Leaf writes when it finds that the saved source changed, as when someone opens or
reads the page. Its `revision` is the revision's number, one more than the last, and its
`ts` the date the revision went live.

The same event carries what the revision changes, so no reader sees the revision without
it:

- **`replaced`**, what the old revision held that the new one lacks and, where the new
  one reorders a container, the new rank of each move into it ("Position moves"). The
  live markup and all the `replaced` fields before it say what every earlier revision
  held, so no reader has to parse an earlier revision.
- **`invalidated`**, the ids the new revision marks `invalidated` and the old one didn't, or
  whose edit the old one `kept`, which take back the user's decisions resting on them
  ("Widget answers").
- **`kept`**, by draft, the edit the user had saved there and the agent hadn't been told
  of as this revision rewrote the draft or marked it `invalidated` ("Widget answers").
- **`moved`**, where the revision leaves each open thread whose words or part it
  dropped: on the thread's element where that survives, and otherwise nowhere, which
  detaches the thread. It never picks other words: only the agent knows what its rewrite
  did with them, so only a reply places the thread on a new passage, and one that brings
  the revision and places its own thread wins. A change to data makes no revision and
  moves no thread.

## Undo

The user may withdraw any event of their own that they haven't withdrawn already and
whose kind `$events.kinds` marks `undoable`, however far the agent has got with it. An
undo can't be withdrawn, and nor can an action that ran a package's script
(`$verbs.runs`), since an undo wouldn't take back what the script did. A message with an edit in force is withdrawn only after the edit
is, so a page that hadn't heard of the edit doesn't take its words away.

`undo` names the event it withdraws, and both stay in the log. Every reading skips the
withdrawn event, so the page shows what its remaining events and the revision's markup
say. An action's undo therefore brings back the action before it at the same key
("Admission"), if a revision hasn't taken that one back ("Widget answers", rule 2).

A withdrawn message disappears unless a task stands on the thread it opened, or a later
message still in force, other than a progress line, replies to it. Then it keeps its
place with no words, and its `withdrawn` field holds what it said. Only the user's own
words may still reply to one that has disappeared, since they may be typing them as the
undo arrives from another device. Either way it is no longer an input: the agent owes it
nothing, and it and its edits reopen nothing. An answer the agent already gave it still
settles the inputs before it.

The undo shortcut withdraws the user's newest event, leaving aside undos, events already
withdrawn, `read` and `seen`, or does nothing. Where that event no longer sets anything
on the page, such as a pick of an option that a later revision invalidated, or can't be
withdrawn, the shortcut does nothing rather than reach past it to an older one, and a
notice says so. The
server serves the list it walks (`../serving/served-page.ts`), and the browser applies
no rule of its own.

## Authorship and attention

The server stamps a browser's event `user`, or `page` for an `error`. Admission fills an
agent's event with the `agent` name and `session` id of the session that posted it, from
the poster's environment. It doesn't take them from the page's claim, which names the
one session holding the page, because other sessions may write to the page too. The
session id is the identity, since anyone may choose a display name. A writer acting for
another session names that session itself.

`attention: true` marks an event the agent must hear. Admission decides it once, so
later replies and revisions don't change it, and every consumer reads the stamp through
`requiresAgentAttention` (`events.ts`):

- Every message and reaction of the user's has it, and so does every page error and a
  render reading that holds a failure.
- The user's other input has it when its verb declares `task: true`, when it is a
  save that left out a change (`unmerged`; `settledAttention` in `admission.ts`), or
  when it changes a question or an owed answer (`attentionReading` in `workflows.ts`). A quiet act (`isQuiet` in
  `../../browser/runtime/shared/question.ts`) changes none of these.
- An `undo` has it whenever the event it withdraws did, or was an edit a revision `kept`,
  since the agent may have been told of that event. The withdrawn event itself is no
  longer input (`unacknowledged`).
  It also has it when it withdraws an action whose widget the agent may
  have written it into since (`writtenSince`): its data was written after the action, or
  its markup changed and holds what the action records. For a position, only a change in
  the units' order counts, and where a verb that isn't quiet declares no `record`, any
  change does.
  Then only the agent can take it back.
- The agent's messages, the user's `read` and `seen`, and a render reading with no
  failure never have it.

Two things without it still reach the agent, in the next delivery that something else
causes, or with the user's next message in chat (`deliverable` in
`../agents/delivery.ts`): what a render reading advises, and
what the user has changed through a widget, such as a saved draft or a moved card. The
delivery carries each change as it then stands, so it leaves out one the user replaced
or took back before the agent heard of it, and a quiet act made before an answer its
widget has given since, which sent what it held (`changesSince` in
`../agents/page-ops.ts`). Beside words of the user's it also carries each quiet act that
stood as they wrote them, which the words may be about (`goesAlong` in
`../agents/delivery.ts`). `leaf task status` and a reply
that answers also tell the agent what the user has changed since it last heard
(`changesUnheard` in `../agents/page-ops.ts`). A quiet act in a delivery says `sent: false`, one that ran a package's script
(`$verbs.runs`) included. A script that fails is a page error, which has `attention`. A `resolve` or `reopen` without `attention` goes
in no delivery, since it changes nothing the agent has to do, and the next delivery from
its thread says whether the thread is closed.

## Admission

`admission.ts` admits every event before it is written, inside a page transaction. A
transport decides only which kinds and fields it accepts.

A browser retries a post whose answer it lost, so each carries an `attempt`. An attempt
the log already holds returns the stored record and appends nothing, and the same
attempt with another payload is refused. A draft keeps one attempt in every tab that
shows it and across a reload, so the same message sent again from another revision, or
with other sections in view, is the attempt the log holds (`attemptPayload`). A refusal
carries one finding and `final: true` (400, or 409 for a reused attempt). An unexpected
fault answers 500 without `final`, since the append may have happened, and the browser
sends the same attempt again.

An event is checked against the vocabulary of the revision it was made on, which is the
widgets and verbs that revision's layer declares (`../source/layer-registry.md`). So
changing the page's layer can't reinterpret a document the user already acted on. An
action is refused if another browser's set the same `unit`, or if either of the two sets
the widget whole, when the other came after the last `seq` its widget showed the user
(`through_seq`) and hasn't been taken back. That is the last its tab had read, but a
widget shows the user's own unanswered act over anything the tab reads later, so another
act of the same verb there meanwhile carries that one's. An `attempt` starts with its browser's id.
Where one act is quiet, as a form's settings are, and the other isn't, as its answer, neither refuses the other at the same `unit`. What a later reader couldn't
recover without that vocabulary, admission records in the `meaning` of each `action`:

- **`scope`** says whether the widget is in the page's `revision` or in a message.
- **`unit`** is the part of the widget's state the event sets. `[widget, unit, verb]` is
  the event's key. The newest event in force at a key wins, and different keys don't
  affect each other.
- **`depends`** lists the ids the event rests on. An id counts only while the current
  document holds it inside the widget, so restating an element that has moved out of the
  widget doesn't affect the event. An action that sends what the user set across the
  widget, as Done on a multiple choice or a table and a form's send do, rests on every
  element inside it.
- **`state`** is what the verb set and the values it accepted, as the event's revision
  declared them. When a later layer has the verb set something else, or no longer
  accepts the event's value, the event stays in the log but sets nothing
  (`../source/layer-registry.md`). A new description or `task` leaves the event in
  force.
- **`answer`** is present on an action that answers its widget's question, even one the
  page only ever showed settled (`question` in `../../browser/registry.json`), and absent
  from one that clears the answer (`givesAnswer`). It holds the
  thread the widget's `resolves` names, which the action closes, or null. It is null too
  when the action declines what the widget proposed, or the widget had stopped asking.

Admission also records in `facts` what the page said as an event was made: the event's
revision, or the message holding the widget, with the drafts the user rewrote and the
suggestions they decided as they then stood. Every description of an event takes its
words from there, so rewording or removing an element later, or taking the version's
files away, changes nothing the event says. `$events.kinds.comment` declares the fields,
and `facts.ts` says what the words of an action are. Nothing a tab is sent carries
`facts`; only the raw log (`GET /api/events`) does.

- An `action` records the words, cut short where they are long, and the names of the
  elements it names (`excerpts`, `names`). A quiet action records that it isn't `sent`.
- A message records the element its anchor names (`element`), or the names of the
  elements in its `viewing` (`names`).

### Position moves

A move is an action that puts one child of a container somewhere else, and that child is
its `unit`. It records a rank between the units that the revision authors in the
container rather than an index, so withdrawing one unit's move never shifts another. A
revision that authors the container in another order gives every move in force a new
rank among the revision's own units (`translatedRanks`). That includes a move overridden
by a newer move of the same unit, so that undoing the newer one puts the unit back where
the user had left it. The server and the browser both place a move at its latest
translated rank.

A move stands only while the page holds both the child and the container it was moved
to. Once a revision takes the container out, the child is back where the HTML has it,
and no earlier move of it comes back. Leaf tells the agent, unless the revision wrote
the child somewhere new (`unplacedDecisions`). A revision that brings the container back
brings the move back with it.

A move made on an older revision goes after the nearest unit above it there that the
container still holds in the newest (`lateRank`), and moves nothing else. Its
`detail.rank` stays as the older revision's units gave it, and `meaning.rank` holds its
rank in the newest, which a reading of an earlier revision leaves out. The move is
refused if its widget no longer has the container (`left-out-widget`).

### Widget answers

Three rules decide whether a widget's question is answered and what a revision does to
the user's decisions:

1. **The latest act on the answering verb decides.** The question is answered while that
   act stands and gives an answer, as every one does but one whose `detail.value` is
   `null`, which clears the answer. The clear replaces the answers before it, and undoing
   it brings the last of them back. The server reads this from the log (`meaning.answer`
   on the act in force, `reduceQuestions`), and the browser from the same rule on its own
   fold, so a press answers its question before the log has it.
2. **A rewrite retracts only what it restates.** A revision that adds `invalidated` to an
   element removes it from the decisions resting on it that were made on earlier
   revisions (`invalidatedReading`). A pick, which records a set, loses that member and
   keeps the rest, the user's own words beside it (`$verbs.words`) included. A pick that
   loses every member and holds no such words stops applying, so what the revision marks
   `selected` shows. One the user emptied themselves still stands. Restating the whole
   widget leaves the pick whole, along with whatever they have changed on it since they
   last sent it, which the revision's author was never told of. Any other
   decision resting on it stops applying. No decision the user had already replaced
   comes back. A pick also leaves out each member the page's markup no longer holds in
   the widget, `invalidated` or not, and sets it apart with the name it had
   (`detail.removed`, by id), so what they decided stays on the page and the agent still
   reads it, and neither takes it for the user's own words. Their next
   act on the verb leaves it out, as an act names only what the page holds. Losing it asks
   again only where it leaves no member and the user wrote no words. A member that `invalidated` took
   out before it went keeps no name. Leaf tells the agent, as it does
   of a move whose place has gone (`unplacedDecisions`). A member a later revision
   brings back is picked again unless the user has picked since. An action from a tab still showing the old revision is read
   the same way when it arrives. One that `invalidated` would stop applying at once is
   refused (`staleDecisionError`), so the tab gives the user back what they did, and so
   is an edit of a widget's words that the live revision no longer holds.
3. **A restating revision asks again.** The question of a widget that is invalidated, or
   that holds an invalidated element, is open until an answer made on that revision or a
   later one. A thread that the answer had closed opens with it. An action made on an earlier revision that arrives
   late doesn't answer it, and nor does an undo that leaves no action made since, even
   where an older decision stands again. Editing the markup without `invalidated` asks
   nothing again, unless it leaves a pick without members (rule 2).

**The user's own words outlast a revision whose author wasn't told of them**
(`knownInput`). Where the user has saved a draft (a `body` record) and the agent hasn't
been handed that edit, a revision that rewrites the draft names the edit in `kept`, and
the edit stands even if the revision marks the draft `invalidated`; undone, it leaves the
draft as that revision wrote it. The edit then reaches the agent as input it must hear
(`unacknowledged`), and the mark, left on, takes the edit back at the next revision after
that.

The server serves each decision as it now stands (`detail`, and the `value` recorded in
it), and the browser folds that rather than the detail the event was logged with.

## Following the log

`leaf page events PAGE --follow [--after SEQ]` prints each stored record after `SEQ`
(default `0`) as one JSON line, `meaning` included, and then each event as it is
admitted, whichever process appended it. `seq` is the resume cursor: `--after` with the
last printed `seq` neither misses nor repeats an event. A reader skips fields and kinds
it doesn't know. `SIGINT`, `SIGTERM` and a closed stdout end the feed with exit `0`. If
the log is removed, replaced or cut below what was read, the feed exits `1` with
`<log> is gone`, because its `seq` numbers no longer name that file's lines. A feed
started afterwards can't tell, and goes on from that line of whatever file is there.

The feed covers the log only. Values under `data/` have no sequence number, so read them
from `leaf page state` or the files.

## Threads

### Turns

The user's inputs in a thread are their messages, reactions and edits there, and their
actions on widgets that its messages hold. The agent owes each an answer, except an
action that answers no question. A reply whose `responds` names an input settles every
input waiting up to that one (`settle`). It is admitted only while the input it names is
the newest in force in the thread, so an answer never settles words the agent hasn't
read. A reply without `responds` settles nothing.

The page's views read what these rules made of the log from `GET /api/turns`
(`turns.ts`), rather than folding the log again.

`no_reply: true` settles without saying anything: it adds no message, marks nothing
unread and reopens nothing. The browser can post neither it nor the reply's other agent
fields, such as `responds`, `task` and `question` (`$events.kinds.reply.browser`).

A thread closes and opens again by these rules:

- The user's `resolve` takes the thread off their list and ends the questions asked in
  it. It settles nothing: the agent still owes what it owed, and its reply lands in that
  thread. The agent's own `resolve`, or the user's answer on a widget whose `resolves`
  names the thread, answers for the thread: until it reopens, the agent owes only the
  user's later answers on its widgets, and then owes again what was unanswered.
- A `reopen` opens it again. So does a reply in words, the agent's emoji, or the user's
  edit of a message. The user's reactions, progress messages, failure answers and
  `no_reply` don't.

When a harness gives up on an input it writes a `failure` code, on a reply in the thread
or, for an answer on a page widget, on a `failed` `delivery` event (`failAnswer`). The input then
waits on the user. Only the harness writes `failure`.

An agent's message waits on the user only where it asks a question:

- **In words** (`question: true`). The question's id is `message:<id>`, and the user's
  next message in the thread answers it, whatever it says. Where those words didn't
  settle it, the agent asks it again under the same id and words by giving a later
  message's `question` a list holding that id.
- **With a widget** in its markup that declares `question`. The question is open until an
  action on the widget answers it ("Widget answers"). Leaf leaves `question: true` off a
  message that holds such a widget, so that the message asks one question.

While the agent owes the user's words in a thread an answer, the widget questions that
thread is about are the agent's to move, so they leave Questions: the question of a page
widget the thread is anchored on, and those of widgets in its earlier messages. They
return once the agent replies, unless an open task names them in `blocks`. A delivery that
owes a reply lists the page's open `questions`, whether or not its message is about one,
so that the agent can choose which to gate, and `leaf task create` names those that
still stand in Questions. A thread on one item of the asking widget takes no question off the list, since the widget's other items still wait
on the user (`questions.heldBy`): one `item` or `part` it draws, or an element inside it
where one of its verbs declares a `unit`, as a table's rows each have an answer.

A `resolve` by either side ends every question asked in the thread before it, and a
reply that reopens the thread doesn't bring them back. A `reopen`, or an undo of the
resolve, brings them back, except that the agent's `reopen` doesn't bring back a
question that the user's `resolve` ended.

### Reactions

A reaction is a `comment` or `reply` whose content is one `emoji` instead of `text`. An
agent's is always a reply. It counts as any other message does: one from the user gives
the agent a turn to settle and answers the agent's earlier questions in the thread, and
one from the agent answers the user. But the user's reopens nothing, and the page draws
it as a chip on the message it replies to.

### Read state

Reading is separate from whose turn it is, and settles nothing. Each wording of an
agent's message, the original and each `edit`, is unread until a `read` event names it
or the user acts in the thread after it (`unreadContent`). Correcting a message of their
own isn't such an act, since the answer can arrive out of sight below it. `seen` does
the same for the page: it names the newest live revision a visible, focused tab showed
the user, posted as they leave. A browser that a script drives posts neither
(`browser/runtime/transport/user-attention.ts`). Neither reaches the agent. A page has
one user, so neither names an account. A hosted copy is viewed by someone else, so it
leaves `seen` out of what it serves.

### Messages

- **Edits.** An `edit` replaces the text of a message its own side wrote, and one agent
  session may correct another's. An edit by the user is an input, answered like a
  message, by a reply whose `responds` names the edit. An edit by the agent gives nobody
  a turn. A browser's edit names its `base`, the wording it was written over, and is
  refused once that isn't the latest, so a stale tab can't overwrite another's words. An
  `edit` with no text deletes the message, which keeps its place so that its replies
  keep their context.
- **Widgets under an edit.** The user's action on a widget in a message is keyed to the
  widget's id, so it applies to whatever markup an edit leaves under that id. No other
  message or revision may use an id that any wording of a message held, or the action
  would land on another element.
- **Titles.** `title` on a comment or reply names the thread only where it has no title
  yet, and `thread_title` renames it.
- **Summaries.** A summary covers the messages from `from` through `through`. It
  replaces every earlier summary it overlaps, whole, and an edit under it leaves it
  standing. One whose first or last message has left the thread no longer applies. It
  answers, resolves and marks read nothing.
- **Progress.** An agent's reply with `progress: true` says how the work is going. It
  takes no part in turns. Where it is addressed to work the agent owes, it also carries
  `start`, so the message and the status line stay one fact. The agent's next message in
  the thread replaces it. If the user has written in the thread since, another progress
  message leaves both standing in the record, and only an answer or other full message
  ends them (`progressCompletions`). The thread shows the latest alone, at its foot. It also stops showing once its start or its session has
  ended, provided no earlier message of the user's still waits for an answer.
- **Moves.** An agent's reply may move its thread with an `anchor`, or detach it with a
  null one, so the move and the words explaining it are one event. A thread whose
  comment `holds` a widget can't move.
- **Markup.** Messages are stored as the Markdown they were typed in and drawn by the
  serving Leaf. HTML, widgets included, draws only in an agent's message, checked
  against the page's registry when it is written, and shows as literal text in the
  user's.
- **Images.** A pasted image is uploaded to the page's `media/` first and linked from
  the message as Markdown, so no event has an attachment field. An agent's message that
  links a `/media/` file the page doesn't have is refused. Leaf keeps the file of an
  abandoned draft, because nothing can prove that no event or revision links it.
