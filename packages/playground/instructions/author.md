Use `lf-playground` for a form, an interactive comparison or a live preview. Write the
fields as ordinary HTML (text boxes, numbers, dates, ticks) in a `<form>` and put
`<lf-playground>` round it. Leaf keeps what the reader enters, sends it to you when they
press the form's submit button, and lets them take it back. A form without a submit button
is for exploring, and sends nothing. You can use `lf-options` when still pictures and words
let the reader judge each option.

## Make a form a playground

Start from the page you would write without Leaf, with its own form, layout and script.
Then put one element round the form and whatever should follow its values:

```html
<lf-playground id="studio-plan" label="Which plan suits the studio?">
  <main>… the page, with its <form> …</main>
</lf-playground>
```

Remove your script's own sending on submit, such as a `fetch`, and keep everything else.
The browser's own validation holds a form back (`required`, `pattern`, or
`setCustomValidity` for a check of your own); `preventDefault()` on `submit` doesn't. The page looks as
it did. `label` is the question On Me lists; leave it out inside an `lf-group`
whose heading asks it. Then write what the agent should do with the answer as one sentence
beside the submit button, with each setting in it:

```html
<lf-playground-output>Set up <output for="plan"></output>.</lf-playground-output>
<button>Choose this plan</button>
<button type="reset">Start again</button>
```

The reader watches the sentence change as they turn a setting. Without it, the names and
values are sent alone.
With no layout of your own, add `controls="rail"` or
`controls="top"` (`lf-playground` in the page reference).

## What the reader is deciding

A control that starts on your proposal, such as each dinner in a week you have planned, is
a setting: put all the settings in one form, whose button accepts them together, and ask a
separate question only where there is no answer yet.

Let the reader see the result while their hand is still on the control.
Someone tuning a line of type for a book cover needs to see the whole
cover. Which word wraps first on the smaller paperback? A single
control for scale can help them explore quickly if they can also see
the type sizes in points that will go to the printer.

The **preview** shows the result. **Choices** change the design.
**Presets** set several choices at once. **Scene** controls change the
conditions you see it under, such as the theme or which row has focus.
Show every design in the same scene, at the same scale and with the same
content. Use the real component with its own assets and behaviour where possible.
When a preview shows sample words, make them a field, so the reader can try their own.

When changing an existing design, put it beside the alternatives. Label
the current version **Existing** or use its branch name, such as `main`.
Label the version that follows the choices **Proposed**. Call a preset
that reproduces the current design **Match existing**. With several
alternatives, give each a descriptive name. A single preview needs no
comparison labels.

Keep the controls and the parts being compared still as settings change
(`references/page-margins-and-layers.md`, "Space for changing text").
Whole pages can run in `<lf-sample window>` (`references/live-samples.md`), and
`lf-motion` can play several animations in sync.

## Arrange the comparison

Put controls beside what they change. For a single-screen tool in Leaf's layout, use
`<main class="layout-workspace">` (`references/page-layout.md`) and one stage element, so
the preview and controls fill the window. A preview that adapts to its width with
`@container` gives itself a container.

Let the reader compare alternatives together and inspect one closely.
For tall alternatives, let them switch between a scaled overview and
actual size. Give each alternative its own radio in its card, so the
reader picks it where they see it, and show the selection on the design
itself with `:has(:checked)`. A `<label>` round the card, or one whose `::after` covers
it, lets the reader press anywhere on it.
Keep a setting separate when the reader might want it with any design.
Give each `<fieldset>`, option `<label>` or card, and
`<lf-playground-preset>` its own `id` (not just the inner `<input>`) so the
reader can comment directly on each control or option.
Name each option in a few words, and say what it means and costs in a
`<small>` after the name. To explain a setting, write its name in its legend as an
`lf-gloss`: the reader points at the name to read the explanation, or presses it to keep
it open.

## What reaches the agent

Where the answers are a few buttons, such as Approve and Hold, give each a `name` and
`value`. Where the question is the settings themselves, one button with no `name` sends
them. Put settings that change only the conditions the preview is seen in, such as a
sample journey while the reader sets fares, in a second form with no submit button.

A field's `name` is what sends it, in letters, digits, hyphens and underscores. Range and number inputs send
numbers, a checkbox sends a boolean, several checkboxes with one name and multiple selects
send arrays, and other fields send strings. An empty number and a radio group with no
selection send `null`. The browser holds back a form with a number outside its `min` and
`max`, or an empty `required` field, and tells the reader why.

A submission also lists in `changed` the fields whose value differs from the authored
default. The others stand as the page set them: the reader may have agreed with
one or never looked at it, so go ahead with those and name them in your reply. Where each
row needs a decision, write radio buttons with none picked, since an unticked box looks
the same whether the reader decided or not.

Say in `lf-playground-output` where the result belongs and how to check it. Lead with the
settings and keep it short. After applying the recorded choice, make its
settings the fields' authored values so the design stays visible.

## Stateful previews

Stage CSS can transition smoothly between field values using `var(--lf-motion-mark)`
and `var(--lf-motion-ease)`, disabled under `prefers-reduced-motion: reduce`.

A preview that computes results from the fields needs only a page script that listens for
the form's `input` event and reads the form.

Where the user edits something no control holds, such as filter rows or a graph, hold it as
JSON in a hidden field, `<input type="hidden" name="filters" value='[…]'>`. The page script
draws an editor from the field's value and records an edit as a user's own
would be:

```js
const input = form.elements.filters;
input.value = JSON.stringify(next);
input.dispatchEvent(new Event("input", { bubbles: true }));
```

Presets, reset, undo, reload and submission then treat it as any other field. Give
the editor's own controls `form=""`, so they aren't part of the form. Store the data
independently of how it is drawn, with stable item keys. Convert canvas or SVG pointer input
to model coordinates with a matching keyboard route, and dispatch `lf-layout` after geometry
changes. Write the part of the instruction the data decides into an element of its own inside
`lf-playground-output`.

Before handoff, verify that previews and measurements match values, the standalone
instruction reads on its own, fixtures are local, and decisions survive Reset and reload.
