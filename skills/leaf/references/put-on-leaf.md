# Put a finished page on Leaf

The page keeps its layout, words, controls and script: change only what takes an answer from
the user. They may be reading it already, so make all of the changes in one save, after the
command that lets the page use the element:

```bash
leaf page init --package playground <page>
```

## Take each answer

Find every place where the page takes something you need back: a pick, a form, a note, a
quiz, settings to tune. Each is a plain `<form>` with a submit button, and gets one element
round it:

```html
<lf-playground id="store-ask" label="Which retry store should we build?">
  <form>… the page's own controls, each with a `name` … <button>Record decision</button></form>
</lf-playground>
```

Pressing the button sends you the named fields. Leaf draws a note under it: “✓ Sent to
Claude” with an Undo, then “Changes not sent to Claude yet” once something has changed, until
the next press. So the page needs no such line of its own. `required`, Enter and reset work
as on any page.

- **`label` is the question on the user's list, On Me**, read away from the page, so it names
  its subject: “ESC-4107, Northwind can't log in: what should happen?”
- Give each question the user can answer by itself its own form in its own
  `<lf-playground>`, with a lowercase `id`.
- Where one press decides, each choice is a submit button:
  `<button name="action" value="refund">Refund</button>`. All of them share one `name`, and
  the pressed one has `aria-pressed="true"`. A note beside them is a field of the same form.
- Leaf finds the questions in `index.html`, so write each form there, even where a script
  draws the rest of the page.
- Take out what your script did to send or save the answer. Hold an incomplete one back with
  `required`, `pattern` or `setCustomValidity`: `preventDefault()` in a `submit` handler
  doesn't stop Leaf sending it.
- A control that only explores the page, such as a tab or a filter, stays as it is.

## Keep the page's own record of it

What the page shows of a decision, such as its confirmation, a count or a table of answers,
stays too. What follows from a field, such as a list that a swap changes, is still drawn
from the field, which Leaf fills in again after a reload, sending its `input` event. What
was sent comes from Leaf:

```js
// What was sent, such as {action: "refund", note: "…"}, or null before that and after Undo.
const sent = (id) => JSON.parse(document.getElementById(id).getAttribute("data-lf-playground-chosen"));
document.addEventListener("lf-page-interface", draw);
new MutationObserver(draw).observe(document.body, { subtree: true, attributeFilter: ["data-lf-playground-chosen"] });
```

`draw` is the page's own function, reading `sent(…)` where it read its saved copy. The time
of an answer isn't in it, so keep that in the page's own storage.

## Let Leaf open what the page hides

Where a tab or a script hides something with an `id`, use `hidden="until-found"` in place of
`hidden`, and show it when Leaf or the browser's search asks:

```js
document.addEventListener("beforematch", (event) => show(event.target.id));
```

## Look at it once more

Sending, Undo and coming back after a reload are Leaf's own, and need no trying. What can
still be wrong is your `draw`. To see it, open `index.html` from disk with your browser
script, set `data-lf-playground-chosen` on the element to what a press would send, and take
it off again. Don't press anything on the served page, where Leaf records it as the user's.

End your turn with the page's URL and what you need from the user. Their input wakes you.
