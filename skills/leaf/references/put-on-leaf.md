# Put a finished page on Leaf

The page keeps its layout, words, controls and script: change only what takes an answer from
the user. They may be reading it already, so make all of the changes in one save, after the
command that lets the page use the element:

```bash
leaf page init --package playground <page>
```

## Take each answer

Find what the page needs back from the user, which may be nothing. Each is a plain `<form>`
with a submit button and one element round it, as below, and waits on the user's list, On
Me, until they press the button. Take out a box that is only for remarks, since they can
comment on any passage.

- **A question has no answer until the user judges it**, such as a pick, a quiz or an action
  to approve. Each one they can answer by itself gets its own form.
- **A setting starts on what you propose**, so a user who likes it has nothing to change.
  All of the page's settings go in one form, with one button to press once they are happy,
  whether or not they changed any.

```html
<lf-playground id="store-ask" label="Which retry store should we build?">
  <form>… the page's own controls, each with a `name` … <button>Record decision</button></form>
</lf-playground>
```

Pressing the button sends you the named fields. Leaf draws a note under it: “✓ Sent to
Claude” with an Undo, then “Changes not sent to Claude yet” once something has changed, until
the next press. So the page needs no such line of its own. `required`, Enter and reset work
as on any page.

- **`label` is the question On Me shows**, read away from the page, so it names its subject:
  “ESC-4107, Northwind can't log in: what should happen?” The element's `id` is lowercase.
- Where one press decides, each choice is a submit button:
  `<button name="action" value="refund">Refund</button>`. All of them share one `name`, and
  the pressed one has `aria-pressed="true"`. A note beside them is a field of the same form.
- Leaf finds the questions in `index.html`, so write each form there, even where a script
  draws the rest of the page.
- Take out what your script did to send or save the answer. Hold an incomplete one back with
  `required`, `pattern` or `setCustomValidity`: `preventDefault()` in a `submit` handler
  doesn't stop Leaf sending it.
- A control that only explores the page or keeps the user's place, such as a filter, a
  calculator or a list to tick off, stays as it is.

## Keep the page's own record of it

What the page shows of a decision, such as its confirmation, a count or a table of answers,
stays too. What follows from a field, such as a list that a swap changes, is still drawn on
the form's `input` event, which Leaf also sends as it restores a change they haven't sent,
after a reload or on their other devices. What was sent comes from Leaf:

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

End your turn with the page's URL and anything you need from the user. Their input wakes
you.
