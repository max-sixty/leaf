# Live revisions and user state

## What the file doesn't show

The HTML is what you wrote. `leaf page state <page>` lists, by widget, each user action
still in force, and where the two differ the page shows the user's action. Read it before
you change a widget the user has acted in. It also says:

- `source.live` is false where `index.html` differs from the live revision, and
  `source.error` says why. Reconcile the two by id and content before editing. Where the
  error names `leaf page init`, run that first and read the state again.
- `data_bindings` names each data source and the widgets that read it (`leaf data set`
  changes a stored one's value), and `files` each file bound with `leaf file bind`.

A widget's entry in `leaf page reference <page>` says how it keeps the user's answer and
presents it once the question is settled.

## Stamp several authored files together

When the HTML and its modules must change together, write the new `index.html` and the whole
`page/` tree to a separate directory, then replace and stamp them in the same command.
`<digest>` is the `source.digest` of the `leaf page state <page>` you read before editing:

```sh
leaf page stamp <page> --replace <candidate> <digest> --text 'Updated the page'
```

## Revisions and user-owned words

- **Wording the user has seen and might prefer to keep**, such as a passage they approved:
  put the change up as an `lf-suggestion`, linked to its thread where one asked for it, and
  introduce the first in prose, saying that they can comment on its new words too.
- **A passage whose wording is theirs**: a draft they edit, such as `lf-draft`. Their saved
  words stay in effect across revisions.
- **Anything else**, new content and corrections included: write it directly, and name a
  rewrite in the version note.

## Honor user state

The event log is the only store of the user's choices, added options, edits, moves and
suggestion outcomes, so leave them out of the markup.

Show an answer as soon as the user gives it, and add what came of it when the work lands.
Their own press on a widget shows it at once. Where they answered in words, as in chat or
another thread, the page goes on asking until a revision settles the widget as its
instructions describe. If work follows, save that revision by itself before you start,
and say beside the answer that the work is still to come.

Once you have acted on an answer, say beside it what you did. Where it has led to finished
work outside the page, such as a fix, bring the rest of the page up to date with that at
once, a patch it shows included, and keep the options so they can pick again. Once the
user is done or moves on, settle a widget they pressed or fold a decided suggestion into
prose. Keep the ids of the content you retain, and the meaning of what the user decided.
To ask again about a decision, follow the registry's `$restated`.

## Make changes easy to find

Mark each large addition since the user last looked, such as a `.lf-tag` reading
"new" beside a new section's heading, and remove the marks in the next revision.

## Keep the current page current

[SOUL.md](../SOUL.md), "Keep the page current and the record trustworthy", sets the
goal: the page is the one you would write now for a reader arriving now. It keeps open
only what that reader needs for the current work, however true the rest remains, and
shows each result on something that still exists. The rest goes, such as a concluded
run, a superseded section or material about something since removed, or is collapsed
where the current work still rests on it. Threads and user state follow ids,
so a passage you keep keeps its id wherever it moves, and moving it needs neither a
suggestion nor `restated`.

When a revision removes a passage a thread quotes, `threads.md`, "Preserve revised
anchors", says where the thread goes and how to move it onto the passage's replacement.

A work list shows unfinished items. When an item of a plan, backlog or list of
problems is done, cut it down to its outcome and move it to the finished work,
collapsed after the open work, such as a `<details>` at the bottom or a separate tab.
On a long-running page, drop older finished items from `index.html` once the reader no
longer needs them, leaving a count. The log and earlier revisions keep their history.
A widget that tracks completion itself, such as a board or task list, keeps its
members. Keep deferred work in the list with enough context to resume it.

A summary you keep on the page says in a sentence or two where the work stands now, and
leaves each detail to the part of the page that shows it. Each time the work moves on,
rewrite it from the current state rather than adding the news to it.

Anything a decision sets in motion that hasn't happened yet reads as decided, not under
way. Keep the decision's result and its evidence in the current reading flow while the
reader still needs them, and retire the superseded interaction as finished work. Pose
anything still worth asking as a new decision with new ids.
Keep a section open while the user is still commenting there.

When a revision completes what an open thread discusses, reply there with the result and
where the page shows it. An edit you make right after the answer that promised it needs no
second reply: end the answer's task.
