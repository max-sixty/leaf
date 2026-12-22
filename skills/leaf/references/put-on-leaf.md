# Put a finished page on Leaf

The page is finished, and its design stays as it is: layout, type, colour, words and
behaviour. Leaf serves it live. The user comments on any passage, their answers reach
you, and each save shows in their open tab. So change only where the page takes an
answer from the user, and make that place look like the rest of the page.

## Serve it

```bash
leaf page init <page> && leaf server start <page>
```

Where `leaf` isn't on `PATH`, run `../../../bin/leaf` from the directory that holds this
file. Give the user the `url` it prints. First copy the finished page to a directory of its
own, to compare with at the end.

A script fetches a file beside it as `new URL("./data.json", import.meta.url)`, and so needs
`type="module"`. Put the body's content in one `<main>`.
Give an `id` to each section and to each thing the user might comment on or link to.

## Take each answer through Leaf

What the user does with a control of the page's own stays in their browser. Find every
place the page takes something you need back, and put the element that records it there:

- **A form, a pick the user confirms with a button, or settings they tune** keeps its own
  inputs, radios and text areas. Put an `lf-playground` around them and around what they
  change (add `--package playground` to `page init`), make their `<form>` a `<div>`, since
  Leaf brings the form, and give each a lowercase `name`. The playground's Submit takes the
  place of the page's own Record, Save or Copy button, in its place and look, with its words
  in `submit-label`. `lf-playground-output` holds the sentence you will act on, with
  `<output for="name"></output>` for each value.
- **A pick made by one press**, with no button to confirm it, becomes `lf-options`, which
  records it as the user presses:

  ```html
  <lf-group id="ship-ask">
    <h2>Ship this patch?</h2>
    <lf-options id="ship" closed>
      <lf-option id="ship-now" label="Ship as written"><strong>Ship as written</strong> <small>3 attempts</small></lf-option>
      <lf-option id="ship-hold" label="Hold"><strong>Hold</strong> <small>No rollout</small></lf-option>
    </lf-options>
  </lf-group>
  ```

- **A pick with a note beside it** goes in an `lf-playground` too, the pick as radios and
  the note as the page's own text area. Where the page had no Save button, add none: hide
  `.lf-playground-actions`, and on the playground's `change` event press its
  `.lf-playground-submit` from the page's script, unless the playground already matches
  `[data-lf-playground-chosen]`, which says there is nothing new to send.
- **Text the user edits** becomes an `lf-draft`.

Take nothing else off the page. A Copy or Export button may go where Leaf now delivers all
it carried, and a way to comment on a line or a passage may give way to Leaf's own, which
is on every one.

A control that only explores the page, such as a tab, a filter or a chart's cursor, stays.

Leaf lists the open questions for the user from the saved HTML. So write each question
there with its heading as the question, even where a script draws the rest of the page.
A script that followed the old control follows the pick:

```js
const draw = () => { const pick = document.querySelector("#ship > lf-option[selected]")?.id; … };
document.addEventListener("lf-page-interface", draw);
new MutationObserver(draw).observe(document.body, { subtree: true, attributeFilter: ["selected"] });
```

`leaf page reference <page> lf-options` prints everything an element takes. Read it for
each one you use.

## Make it the page's own

Leaf's elements take their look from these properties, so set them from the page's:

```css
:root { --lf-paper: …; --lf-ink: …; --lf-accent: …; }  /* Leaf's own buttons and threads too */
#ship { --lf-card: …; --lf-rule: …; --lf-r: …; --lf-ok: …; --lf-ok-wash: …; font: inherit; }
```

`--lf-card` is an option's ground, `--lf-rule` its border and `--lf-r` its corners.
`--lf-ok` and `--lf-ok-wash` are the border and ground of the one picked. Then give
`lf-option`, `lf-option:hover` and `lf-option[selected]` the padding, type sizes and
states of the control they replace. An option draws a round mark at its top right,
`lf-option > [part~=mark]`. To stand it where the old radio stood, give the option room in
its padding and the mark `position: absolute; inset: 10px auto auto 12px; float: none;
margin: 0`. Where the old control was a button, hide it with `opacity: 0`. A playground's
Submit is `.lf-playground-submit`, in `.lf-playground-actions`.

## Compare it with the page you finished

`leaf page check <page>` says what keeps the page from showing. Fix each `error`, and
weigh each `advice`. Then picture the old page and the new one at the user's window size,
from top to bottom, and look at them side by side. Nothing should have moved, and each
place that takes an answer should look as good as the one it replaced. For the picked
state, set `selected` on an option in a copy: `leaf page export <page> --draft --runtime -o
try.html` makes one that opens from its `file://` URL. A press on the served page is
recorded as the user's. `"$(leaf --root)/.venv/bin/python"` has Playwright, and a served
page never reaches `networkidle`, so wait for an element.

End your turn with the page's URL and what you need from the user. Their input wakes you.
