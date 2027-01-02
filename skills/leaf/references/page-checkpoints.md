# Page checkpoints and ending

## Full review

`SKILL.md`, "Check and review", says when to review. Start with the browser check, which
includes the markup check:

```bash
leaf page check <page> --render
```

Fix every `error`. A `warning` never fails the check, so weigh it for the page's reader.
Warnings that name `widths` count at the sizes the request names or the reader needs,
and at every captured width when it leaves sizes open.

`browser.screenshots` lists the captures. Those at desktop and phone width stop eight
screens down, so look at the end of a longer page yourself. The widest window, the
page's other color scheme and up to three widths where the arrangement changes get one
screen each. Open the ones at the sizes that count, and the other color scheme's. Then
try the reader's task from the first screen with `leaf page try`, by pointer and by
keyboard. What takes hunting, scrolling back or remembering? Can they tell what an action
did, and still see what they need for their next move? For what waits on the user, look at
the first eight `q` stops (`authoring-questions.md`, "On the page"). Check the page against
the request and its evidence. After a fix, reopen only the captures it could change.

A fresh reader given just the request, the captures and the working page can spot what
your own knowledge fills in. Use one for a durable record, a shared page, or an argument
where a missing link could change a decision, and ask them to try the task before they
read the source.

If a gate in `browser.asked` is missing from `browser.ran`, or you can't see the
captures, review the HTML and `leaf page state <page>` and tell the user what went
unchecked.

## Trying the page

To press or measure the page, run `leaf page try <page> <script>`, a file holding
`export default async (page) => { … }` that gets a Playwright page. It runs on a copy,
since Leaf records what your own browser presses on the page as the user's. The copy has
its own copy of each bound file, so a script can try the editor on it.

## Page inventory

`leaf page inspect <page>` counts the page's CSS, scripts and words, or an earlier
revision's with `--revision N`.

## Publish checkpoints

Publish a version of a record at each checkpoint the user would name, such as an approved
plan, a settled stage or completion, and where a reference or an update's `handling` asks
for it. Thread replies and settled presses don't need one:

```bash
leaf page publish <page> --text "<what changed>"
```

A tab at the page's address follows new revisions; `versions/vN.html` below that address
stays on that version.

## Ending

Before you close a page, answer every update and finish your tasks, and publish a version
of a record that still shows any question left open. Then close it:

```bash
leaf page close <page>
```

It keeps the page's files, and is refused, with what remains, while an update, a page
error or a task of yours is open. A session's server stops once no session holds its page
(`serving-pages.md`, "Page lifetime"). The link then stays dead, even once this session is
resumed, until you run `leaf server start <page>`, which serves the page at the same
address. What the user wrote meanwhile in a tab they left open reaches you then.

When the user drops the work and asks you to remove what you made, remove the files you
wrote elsewhere, close the page, and say where its folder is. Delete the folder only when
they ask for their comments and answers to go too. Do that while its server runs, in
place of closing the page, so that each open tab says the page was deleted:

```bash
mv <page> <page>.deleted && rm -r <page>.deleted
```
