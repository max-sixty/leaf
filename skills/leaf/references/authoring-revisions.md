# Live revisions and user state

## Read before editing

Run `leaf page state <page>` and read it beside the active revision's HTML, the file
`active.file` names. The HTML is what you wrote; `state` lists, by widget, each user
action still in force, and where the two differ the page shows the user's action.

When `source.live` is false, `index.html` differs from the live revision and
`source.error` says why; reconcile the two by id and content before editing. When
`source.error` names `leaf page init`, run that command and read the state again, since
the rest of the output may be wrong until you do.

`data_bindings` names each external data source and the widgets that read it; change a
stored source's value with `leaf data set`. `files` names each file bound with
`leaf file bind`, by its binding: the label the page shows and the path on disk.

Read the author instructions for the page's packages and the widgets you are revising
(`page-authoring.md`, "Read the page reference"). They own how each widget keeps the user's
answer and presents it after you have acted on it.

## Stamp several authored files together

When the HTML and its modules must change together, save `source.digest` from
`leaf page state <page>` before copying or editing the files. It identifies the
current `index.html` and complete `page/` tree, including an invalid source save.
Prepare a separate directory holding the replacement `index.html` and whole `page/`
tree, with any media it uses already in the live page, then stamp it:

```sh
leaf page stamp <page> --replace <candidate> <digest> --text 'Updated the page'
```

A successful stamp adds its version note while preserving the existing event history
and external data.

## Revisions and user-owned words

`defaults.md`, "Make changes easy to find", says when to propose a rewrite as a
suggestion and when to write it directly. Write a suggestion, such as an `lf-suggestion`,
following its instructions for markup and for linking a requested fix to its thread.

The user's saved words in a draft they edit, such as `lf-draft`, stay in effect across
revisions. Follow its registry entry for its HTML.

## Honor user state

The event log is the sole store of the user's choices, added options, edits, moves and
suggestion outcomes — leave them out of the markup rather than copying them back in.
Settle a press on a page widget with `leaf task status <page> <event-id> done` once its
work is finished (with `--text "<where the result is>"` when helpful), and update the
page as the widget's instructions describe (such as marking a decided `lf-options`
`settled` or folding a decided suggestion into prose). Revise your own markup when the
content needs it, keeping the meaning of the user's decisions and the ids of content you
retain. To ask the user again about a decision, follow the registry's `$restated`; pose
anything else still worth asking as a new decision with new ids. A worker's report still
stays provisional until the stamped revision its `handling` asks for.

## Restructure the page

`defaults.md`, "Keep the page current", says what a revision keeps open, collapses and
drops. Restructuring the page is an ordinary revision. Threads and user state follow ids
(`page-authoring.md`, "Stable anchors"), so a passage you keep keeps its id wherever it
moves, and moving it needs neither a suggestion nor `restated`.

When a revision removes a passage a thread quotes, `threads.md`, "Preserve revised
anchors", says where the thread goes and how to move it onto the passage's replacement.

Before handing the page back, check that its status, open tasks and outstanding work
agree with what you tell the user.
