# Live revisions and user state

## Read before editing

Run `leaf page state <page>` and read it beside the active revision's HTML, the file
`active.file` names. The HTML is what you wrote; `state` lists, by widget, each user
action still in force, and where the two differ the page shows the user's action.

- `source.live` is false where `index.html` differs from the live revision, and
  `source.error` says why. Reconcile the two by id and content before editing. Where the
  error names `leaf page init`, run that first and read the state again.
- `data_bindings` names each data source and the widgets that read it (`leaf data set`
  changes a stored one's value), and `files` each file bound with `leaf file bind`.

Read the author instructions for the page's packages and the widgets you are revising
(`page-authoring.md`, "Read the page reference"). They own how each widget keeps the
user's answer and presents it once the question is settled.

## Stamp several authored files together

When the HTML and its modules must change together, save `source.digest` from `leaf page
state <page>` before you copy or edit the files. Prepare the new `index.html` and the
whole `page/` tree in a separate directory, then replace and stamp them in one step:

```sh
leaf page stamp <page> --replace <candidate> <digest> --text 'Updated the page'
```

## Revisions and user-owned words

- **Wording that is the user's own, or that they have seen and might prefer to keep**, such
  as a letter they handed you or a passage they approved: from the first version on, keep
  their words as they stand and put up each change of yours as an `lf-suggestion` around
  only the words it changes. A change they asked for goes up the same way, linked to its
  thread; only words they gave you go straight in. Where a file holds the words too, read
  it before you revise the page or write to it, since they may have edited it.
- **A passage they are writing**: a draft they edit, such as `lf-draft`. Their saved words
  stay in effect across revisions.
- **Anything else**, new content and corrections included: write it directly, and name a
  rewrite in the version note.

## Honor user state

The event log is the only store of the user's answers, edits, moves and suggestion
outcomes, so leave them out of the markup.

Change what the user asked for, however they asked, and leave everything else where it
was, including the options they could still pick. Where the change has to move something
else, say what you moved.

Show an answer as soon as the user gives it, and add what came of it when the work lands.
Their own press on a widget shows it at once. Where they answered in words, as in chat or
another thread, the page goes on asking, or showing the pick their words replace, until a
revision settles the widget as its instructions describe. If work follows, save that
revision by itself before you start, and say beside the answer that the work is still to
come.

The `handling` of an answer pressed on a widget says what to change on the page and when
to settle the widget. Fold a decided suggestion into prose. Keep the ids of the content
you retain, and the meaning of what the user decided. To ask again about a decision,
follow the registry's `$restated`.

## Make changes easy to find

Before handing over a changed page, compare it with the last revision the user saw and
mark each significant addition, such as a `.lf-tag` reading "new" beside a new section's
heading. Remove those marks in the next revision you hand over.

## Keep the current page current

[SOUL.md](../SOUL.md), "Keep the page current and the record trustworthy", sets the
goal: the page is the one you would write now for this user. When their request or their
comments brought new work, such as a second version of a change they reviewed, it opens
on what became of each thing they asked for and what else changed, and shows the
difference between the two versions rather than the whole again. What they have read and
still holds folds to one line. It keeps open only what they need for the current work,
however true the rest remains, and shows each result on something that still exists. The
rest goes, such as a concluded run, a superseded section or material about something
since removed, or is collapsed where the current work still rests on it. Restructuring
the page is an ordinary revision. Threads and user state follow ids
(`page-authoring.md`, "Stable anchors"), so a passage you keep keeps its id wherever it
moves, and moving it needs neither a suggestion nor `restated`.

When a revision removes a passage a thread quotes, `threads.md`, "Preserve revised
anchors", says where the thread goes and how to move it onto the passage's replacement.

A work list shows unfinished items. When an item of a plan, backlog or list of
problems is done, cut it down to its outcome and move it to the finished work,
collapsed after the open work, such as a `<details>` at the bottom or a separate tab.
On a long-running page such as an ongoing queue or dashboard, drop older finished
items from `index.html` once the reader no longer needs them rather than letting
retired widgets accumulate there; the event log and earlier revisions preserve their
history, and a summary count on the live page is enough.
A widget that tracks completion itself, such as a board or task list, keeps its
members. Keep deferred work in the list with enough context to resume it.

A summary you keep on the page, such as its lede or a tab's summary, says in a
sentence or two where the work stands now, and leaves each detail to the part of the
page that shows it. Each time the work moves on, rewrite it from the current state
rather than adding the latest change to it, and remove what no longer holds. The user
learns what changed from your reply and the marks beside the change ("Make changes
easy to find"), so a summary need not carry the news.

Anything a decision sets in motion that hasn't happened yet reads as decided, not under
way. Keep the decision's result and its evidence in the current reading flow while the
reader still needs them (`page-authoring.md`, "Reading cost"); retire the superseded
interaction as finished work. Pose anything still worth asking as a new decision with
new ids. Use `$restated` to ask about the decision again.
Keep a section open while the user is still commenting there.

The user reads threads to find out how their input was addressed. When a revision
resolves the question or completes the work discussed in an open thread, reply there
with the result and where the page shows it, so the thread is not left looking
unanswered. An edit you make right after the answer that promised it needs no second reply:
end the answer's task.

Before handing the page back, check that its status, open tasks and outstanding work
agree with what you tell the user.
