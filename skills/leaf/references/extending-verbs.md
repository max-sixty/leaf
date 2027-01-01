# Verbs, `state`, questions, and bound data

What a widget records, hears and shows of a verb, its typed words, its rows of bound data,
and places it draws on demand. See [`extending-leaf.md`](extending-leaf.md) for packages,
declarations, widget components, where a widget keeps its state, coordination, and
keyboard commands.

**What a verb records.** `record: { attr: "choice" }` keeps one value in an attribute,
and `record: { kind: "attribute", attr }` a list of the members that carry it. Words and
a member's place have kinds of their own (`$verbs`). A `detail` schema holds the rest.
`h.props.state.<verb>` gives `available`, and `value` (with a `detail` schema, only the
verb's name), `detail` and `undoable`, which a verb with a `unit` gives for each unit in
`units[id]`. The tag's `question` verb also gives `delivered`, true once the agent has
the answer; because the margin omits _Queued_ and _Delivered_ for answers, draw `delivered`
or `check` on the picked answer with `symbolSvg` from `/runtime/lib/symbols.js` and
`.lf-picked`.

**Who hears of a press.** `"question": "<verb>"` on the tag: the widget asks, and a press
of that verb answers it. `"task": true` on a verb: a press gives you work. Both open a
task on you. `"runs": "start.ts"` on a verb: the page's server runs that script of the
package at once, with the page's directory and the event's id, and you hear only if it
fails (`$verbs`). Use it for what code can do without you, and have the script show the
result, such as with `leaf data set`. Leaf saves any other press and gives you the last
with your next delivery.
An answer must carry all it rests on, such as a slider's value: you never hear of earlier
presses. To clear one, record `{ value: null }`, also before a pick after Done. Where the
verb has an `attribute` record, another page, such as Fleet, can offer each member by its
name, and a press there records it without running your code. An element whose answer can
be several takes `multiple`, which stops that.

**What a press says.** Give `RecordAction` a `summary`, such as `"asked the school about
lunch"`, by which Undo names it. For an answer, give its words, as the picked
names, which Questions shows after "Answered:".

To react when Leaf refuses an action, issue it with `.withAdmission(…)` in place of
`.make(…)`, and map the `"admitted"`, `"refused"` or `"unrecorded"` it ends with
(`Command.map`). `UndoAction` and `ThreadAction` have it too.

**Typed words.** Draw the field with `WidgetField`. It is Leaf's comment box on the
verb's `Draft`, so half-typed words save automatically and survive a reload, while its
keys, errors, Send, border and ring are Leaf's. `framed: false` leaves the last two to a
box round it. The widget needs an `id`:

```js
import { Schema, UiSchema } from "/vendor/effect-ui.js";
import { RecordAction, WidgetField } from "/runtime/leaf.js";

const Message = UiSchema.TaggedEnum({
  Sent: { text: Schema.String },
});

const update = {
  Sent: ($, { text }) =>
    $.run(RecordAction.make({ verb: "answer", detail: { value: text } })),
};

const view = (h) =>
  WidgetField(h, {
    key: "answer",
    props: {
      widget: h.props.id,
      verb: "answer",
      name: "answer",
      label: "Answer",
      hint: "What should change?",
      sends: "send answer",
    },
    onEmit: {
      RequestedSend: ({ text }) => Message.Sent({ text }),
    },
  });
```

To record words as the user leaves the field, such as a reason beside each row, with no
Send, pass `saved`, the words the verb holds now (`""` for none). The field shows them,
and sends a change as the user leaves it, or as it loads where a reload came first. A
field of your own that records on `blur` or `change` never hears either after a reload,
so its words look saved while you never get them.

To read a verb's draft reactively in a component, add `Draft` from `/runtime/leaf.js`
under `reads` with `select: (_model, props) => ({ id: props.id ?? "", verb: "answer" })`.
`Draft.set({ id, verb, unit }, value)` saves words (or `{ text, payload }`, or `null` to
clear), and `Draft.discard({ id, verb, unit })` discards them so Undo reverses it. Draw a
field behind a button while the button has opened it or `h.reads.draft?.text` holds
words, so that words a reload or an Undo brings back have their field.

Where the verb has a `unit`, such as a letter for each row, each unit has a draft of its
own: pass `unit`, the value the action's `detail` names, in `WidgetField`'s props and on
each `Draft` key, or every row shows the same words. Omit it only where a field's words
start a new unit.

Leaf empties the field as it sends, and puts the words back if the answer is refused.
Where `detail` holds other words than the user typed, such as a date read from them, pass
the action the `attempt` that `RequestedSend` also carries, or the field keeps its words.
After an undo, a verb with `record: { kind: "body" }`, or a field with `saved`, keeps the
words for Resume writing (`g i`). Any other verb puts them back in the field, but in a tab
that didn't send them only if it declares `words: true` for words beside what it records.

In a field of your own inside a `Mount`, yield `AtomRegistry.AtomRegistry` to read and
write `Draft.family(key)` (and `registry.subscribe` for changes from other tabs or
undo), and `yield* Draft.register(key, { input: field })` so Resume writing finds it.
Seed `field.value` from `registry.get(Draft.family(key))?.text ?? ""` as it mounts, or
the next key there replaces the words kept. A Discard button runs `Draft.discard(key)`
from `update` (or `registry.set(Draft.family(key), { discard: true })` inside a `Mount`),
which Undo reverses, unlike writing `null`.

**Rows of data.** Spread `itemMarks(key, origin, { label, identity })` into each row's
`.attrs()`, and give the row `.key(key)`, so that the user can comment on it, and Undo of
an answer whose `unit` is the key goes to the row. `label` is the row's name. `origin`
comes from the input's reading, or is `null` for data the page didn't bind. Then:

- With `identity`, a comment follows that subject wherever it moves and whatever its
  numbers become. Give one where a row is a lasting thing, such as a server or a room.
- Without `identity`, a comment is marked as about earlier data once the row's value
  changes. For `origin`, pass `{ source, value }`: the `source` of the reading's
  `origin`, and the row's `valueDigest` from `/runtime/lib/digest.js`, worked out as the
  data arrives rather than in `view`. With the whole `origin`, a change to any row marks
  the comments on every row.
- Each part of a row whose words change, such as its count or its note, needs marks of
  its own, with a key such as `room-3/count`. A comment on a few words of a row loses
  its place once new data rewrites those words, while one on a whole part keeps it.
- Put the marks before your own `aria-description`, which their `label` would replace.
- Give a row that isn't a control `tabindex: "-1"`. Otherwise `c`, after a press on the
  row, comments on whatever holds it, or on the whole page.

An input's reading is `{ value, origin }`, where `value` is `null` until there is data.
Have the view say so, since Leaf shows the user only why a source fails. Declare its
prop as `Schema.optional(InputReading())`, since it is `undefined` where the page binds
nothing. Values are frozen, so copy before you sort. A widget that draws a value late,
as after parsing it, draws it with the `origin` it came with. A widget that shows one
part of a large value exports `select` (`WidgetMeta["select"]`), so that other parts
changing doesn't redraw it.

**Places drawn on demand.** Where a row, page, or visual part is drawn only in another
state, a link to `#<widget id>:<key>` or a thread can't reach it until the widget answers
Leaf's request to show it through the `Leaf` share:

```js
reads: {
  leaf: {
    provider: Leaf,
    optional: true,
    onChange: (ask) =>
      ask?._tag === "Show" ? Msg.Asked({ id: ask.id, key: ask.key }) : undefined,
    report: (model) => ({ shown: model.shown }), // null until something was asked for
  },
},
// in update:
Asked: ($, { id, key }) => $.evolve({ open: key, shown: () => ({ id, at: key }) }),
```

Report `at: null` for a key that doesn't exist. A place that isn't a row of data carries
its key as `data-lf-address`. Until a row is drawn, its threads stand on the widget, or
on the drawn place that a named `standIn` export (`WidgetMeta["standIn"]`) names for it.
