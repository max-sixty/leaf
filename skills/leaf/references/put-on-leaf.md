# Put a finished page on Leaf

The page keeps its layout, words, controls and script. Leaf already serves it, and the user
may be reading it and commenting on any passage. What they press or type in it doesn't
reach you yet, so change only what takes an answer from them. First copy `index.html` and
`page/` to another directory, to compare with. Make the changes in one save, since each save
redraws the page the user is reading.

## Take each answer

Find every place where the page takes something you need back: a pick, a form, a note, a
quiz, settings to tune. Each is a plain `<form>` with a submit button, and gets one element
round it, after `leaf page init --package playground <page>`:

```html
<lf-playground id="store-ask" label="Which retry store should we build?">
  <form>… the page's own controls, each with a `name` … <button>Record decision</button></form>
</lf-playground>
```

The element draws nothing. Pressing the button sends you the named fields, and the button
then takes the answer back. `required`, Enter and reset work as on any page.

- **`label` is the question on the user's list, On Me**, read away from the page, so it names
  its subject: “ESC-4107, Northwind can't log in: what should happen?”
- Give each question the user can answer by itself its own form in its own
  `<lf-playground>`, with a lowercase `id`.
- Where one press decides, each choice is a submit button:
  `<button name="action" value="refund">Refund</button>`. A note beside them is a field of
  the same form.
- Leaf finds the questions in `index.html`, so write each form there, even where a script
  draws the rest of the page.
- Take out what your script did to send or save the answer, and to change the submit
  button's words. A handler that refuses an incomplete answer also calls
  `event.stopPropagation()`, or Leaf records it.
- A control that only explores the page, such as a tab or a filter, stays as it is.

## Keep the page's own record of it

What the page shows of a decision, such as its confirmation, a count or a table of answers,
stays too. Draw it from what Leaf holds, so that it is right after a reload and after Undo.
Leaf fills the form in again and marks the button that sent the answer in force:

```js
// What was sent from `form`, such as {action: "refund", note: "…"}, or null before that and after Undo.
const sent = (form) => {
  const button = form.querySelector("[data-lf-playground-submit=chosen]");
  return button && Object.fromEntries(new FormData(form, button));
};
document.addEventListener("lf-page-interface", draw);  // on load, and after each of your saves
new MutationObserver(draw).observe(document.body, { subtree: true, attributeFilter: ["data-lf-playground-submit"] });
```

`draw` is the page's own function, reading `sent(…)` where it read its saved copy. The mark
reads `edited` instead while the user has changed a field since sending. The time of an
answer isn't in either, so keep that in the page's own storage.

## Let Leaf open what the page hides

On Me and links go to an element by its `id`, so give one to each section and each thing the
user might comment on. Where a tab or a script hides one, use `hidden="until-found"` in
place of `hidden`, and show it when Leaf or the browser's search asks:

```js
document.addEventListener("beforematch", (event) => show(event.target.id));
```

## Compare it with the copy

`leaf page check <page>` says what keeps the page from showing. Fix each `error`, and
weigh each `advice`. Then picture the copy and the new page at the user's window size, from
top to bottom. Nothing should have moved or gone.

A press on the user's page is recorded as theirs, so try the answers on a page of your own:

```bash
leaf page init --package playground <try> && cp -R <page>/index.html <page>/page <try>
leaf server start --lifetime persistent <try>    # leaf server stop <try> when you're done
```

Answer, reload and undo, and read the page's own record each time.
`"$(leaf --root)/.venv/bin/python"` has Playwright, and a served page never reaches
`networkidle`, so wait for an element.

End your turn with the page's URL and what you need from the user. Their input wakes you.
