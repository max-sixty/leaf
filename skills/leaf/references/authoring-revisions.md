# Live revisions and user state

## Read before editing

Before editing a live page, run `leaf page state <page>` and read it beside the active
HTML named by `active.file`. The HTML holds what you authored; `state` holds user actions
in force, which override the HTML on screen.

- When `source.live` is false, `source.error` explains why `index.html` did not activate.
  Reconcile the two by id and content before editing, running `leaf page init` first and
  reading the state again if the error asks for it.
- Check `data_bindings` (`leaf data set`) and `files` (`leaf file bind`) for live sources,
  and check a widget's registry entry for how it stores and settles answers.

## Publish several authored files together

When `index.html` and files under `page/` must change together, read `source.digest` from
`leaf page state <page>` before you copy or edit, stage the full replacement in a separate
directory, and swap them in one step:

```sh
leaf page publish <page> --replace <candidate> <digest> --text 'Updated the page'
```

## Revisions and user-owned words

- **User-owned or already-seen prose**, such as a letter they handed you or a passage they
  approved: preserve their words verbatim from the first version on and propose each edit
  as an `lf-suggestion` wrapping only the changed words, linked to its thread when
  requested. Write straight in only words they gave you. Re-read any backing file before
  editing in case they edited it directly.
- **Drafts they are writing**: use an editable draft widget such as `lf-draft`, unless a
  file holds the words (`authoring-files.md`). Their saved edits survive revisions.
- **Everything else**, new content and corrections included: edit directly, and name a
  rewrite in the version note (`page-checkpoints.md`, "Publish checkpoints").

## Honor user state

The event log is the sole store of user answers, edits, moves, and suggestion outcomes, so
leave them out of markup.

Change only what the user asked for, leaving everything else—including options they could
still pick—in place. Say explicitly if a change had to move something else.

Reflect answers promptly. A press on a widget shows immediately, while an answer given in
chat or a thread instead leaves the widget asking or showing the pick their answer
replaces until you settle it in a revision as its registry instructions describe. If work
follows, save that settling revision by itself first and say beside the answer that the
work is still to come.

Follow a widget answer's `handling` clause for page updates and settling, fold decided
suggestions into prose, keep element `id`s stable, and preserve the meaning of user
decisions. Whenever later work or a thread changes a fact, status, or recommendation you
wrote in an answered question, update it there too, settled or not; an anchored thread
unfolds a settled question beside it. To ask again about a decision, mark the element
`invalidated` (registry `$invalidated`).

## Make changes easy to find

Say what has changed since the user last looked (`viewed` in page state), which can be
many revisions ago: near the top, a dated line for each thing that happened, linked to its
place, and a `.lf-tag` reading “new” beside the heading of each significant new section.
Take a line and its tag off once they have looked since.

## Keep the current page current

Every revision should read like the page you would write today for the work as it now
stands. The user comes back to learn what changed and what waits on them, and reads past
whatever else stands there. So open on those two, the most pressing first, and have an
update that adds something also take off what it finished:

- **One place for each matter**: tell it where the user acts on it, or else where the page
  says how the work stands, and only name and link it elsewhere. Told twice, it is read
  twice, and one telling goes stale.
- **What waits on the user**: ask for what they can act on now, and mention a later step
  only where the page says how the work stands. One question holds all the steps of a
  kind, such as which letters they have sent. What they need only once they act, such as a
  letter's words, waits in a disclosure.
- **Finished work**: cut it to its outcome, in a collapsed section. Drop what the
  current work no longer rests on, older outcomes too, since the log and revisions keep
  their history. Show results only for things that still exist. Leave open a section
  with active commenting, leave self-tracking widgets like boards intact, and keep
  enough context on deferred items to resume them. Stable `id`s move threads and user
  state with relocated passages without suggestions or `invalidated`; see `threads.md`,
  "Preserve revised anchors", when removing quoted text.
- **Follow-up rounds**: open with what became of each prior request and show the delta
  from the last version rather than re-dumping the whole thing.
- **Summaries and status**: rewrite any lede or summary in one or two sentences from
  current state rather than appending a changelog. Present decided-but-unstarted work as
  decided, not under way, keep a decision's result and its evidence in the reading flow
  while the reader still needs them, and pose genuinely new questions under new `id`s.
- **Open threads and consistency**: when a revision finishes work promised in an open
  thread, reply there with the outcome and where to find it, unless a reply there already
  stated it, because ending a task posts nothing in the thread. Before handoff, check that
  page status, open tasks, and what you tell the user agree.
