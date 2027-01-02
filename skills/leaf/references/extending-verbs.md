# Verbs, `state`, questions, and bound data

[`extending-leaf.md`](extending-leaf.md) covers the rest of a package.

**What a verb records** is its `record`, one value, a list of members, words or a place,
or else a `detail` schema (`$verbs`). To take back a value kept in an attribute, such as a
tick or a note, record `{ value: null }`. A `detail` schema also holds what a press that
takes one back records, such as `done: false`. `h.props.state.<verb>` gives `available`,
and `value` (with a `detail` schema, only the verb's name), `detail` and `undoable`, which
a verb with a `unit` gives for each unit in `units[id]`. The tag's `question` verb also
gives `delivered`, which the margin doesn't show for answers, so draw the picked answer's
`.lf-picked` mark as the starting widget does.

**Who hears of a press.** `"question": "<verb>"` on the tag makes that verb's press an
answer, and `"task": true` on a verb makes a press work for you. Either wakes you. For what
code can do without you, `"runs"` names a script of the package, which shows the result,
such as with `leaf data set`. Leaf saves any other press and gives you the last with your
next delivery.
An answer must carry all it rests on, such as a slider's value: you never hear of earlier
presses. Any answer clears with `{ value: null }`, also before a pick after Done.

**In a copy** made with `leaf page export`, an action records nothing, so a widget with
`verbs` gets `readonly` there and leaves out what the user would press to answer. Leaf ends
each open question with "This page isn’t live." Where your send doesn't stand last, draw
that note in its place: `renderHost(h, (root, placeNote) => …)` gives you `placeNote()`, to
call as the view runs, which is null where no note is due.

Where the reader of a copy made with `--runtime` should still try a control, such as a tick
that changes a total, draw it where `exported` is true, keep its value in `Kept` there and
record it on the page. One held only in `Model` is lost at each reload.

**What a press says.** Give `RecordAction` a `summary`, such as `"asked the school about
lunch"`, by which Undo names it. Leave it out of an act that only records a form's
fields, which goes by the fields it changed where the widget says what holds them, with
`declare(node, { lfFields })` from `/runtime/leaf.js`: a function giving a `Map` of each
field's `controls`, and the value it has at its `start`, by name. For an answer, give its words, as the picked
names, which Questions shows after "Answered:".

To react when Leaf refuses an action, issue it with `.withAdmission(…)` in place of
`.make(…)`, and map the `"admitted"`, `"refused"` or `"unrecorded"` it ends with
(`Command.map`). `UndoAction` and `ThreadAction` have it too.

**Typed words.** Draw the field with `WidgetField`. It is Leaf's comment box on the
verb's `Draft`, so half-typed words save automatically, survive a reload, and carry
their `attempt` on `RequestedSend`, while its keys, errors, Send, border and ring are
Leaf's. `framed: false` leaves the last two to a box round it. Where the user can choose
something to go along with the words, draw those controls in its `options` slot: a ⋯
before Send opens them in a row, and `chosen`, a few words naming what the user chose,
stands in the ⋯'s place. Pass `chosen` as `""` while they have chosen nothing, since a
field without it has no ⋯. Keep the choice in the draft's `payload`, which lasts and leaves
with the words. The widget needs an `id`:

```js
const Message = UiSchema.TaggedEnum({
  Sent: { text: Schema.String, attempt: Schema.optional(Schema.String) },
});

const update = {
  Sent: ($, { text, attempt }) =>
    $.run(RecordAction.make({ verb: "answer", detail: { value: text }, attempt })),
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
      RequestedSend: ({ text, attempt }) => Message.Sent({ text, attempt }),
    },
  });
```

To read a verb's draft reactively in a component, add `Draft` from `/runtime/leaf.js`
under `reads` with `select: (_model, props) => ({ id: props.id, verb: "answer" })`.
`Draft.set({ id, verb, unit }, value)` saves words (or `{ text, payload }`, or `null` to
clear), and `Draft.discard({ id, verb, unit })` discards them so Undo reverses it. A
field behind a button starts open when its draft holds words: read `Draft` in a wrapper
component and pass it as a prop to `init` (as `DraftHost` in
`packages/default/widgets/lf-draft.ts` does), or read `readAtom(Draft.family(key))` once
in `init`.

Where the verb has a `unit`, such as a letter for each row, each unit has a draft of its
own: pass `unit`, the value the action's `detail` names, in `WidgetField`'s props and on
each `Draft` key, or every row shows the same words. Omit it only where a field's words
start a new unit. A quiet verb that gathers the question's answer in steps, naming the
same `record` and also declaring `words: true`, shares the question's draft, so give the
two one field.

With `attempt`, Leaf empties the field as it sends, and puts the words back if the
answer is refused. After an undo, a verb with `record: { kind: "body" }` keeps the words
for Resume writing (`g i`). Any other verb puts them back in the field, but in a tab that
didn't send them only if it declares `words: true` for words beside what it records.

In a field of your own inside a `Mount`, yield `AtomRegistry.AtomRegistry` to read and
write `Draft.family(key)` (and `registry.subscribe` for changes from other tabs or
undo), and `yield* Draft.register(key, { input: field })` so Resume writing finds it.
Seed `field.value` from `registry.get(Draft.family(key))?.text ?? ""` as it mounts, or
the next key there replaces the words kept. A Discard button runs `Draft.discard(key)`
from `update` (or `registry.set(Draft.family(key), { discard: true })` inside a `Mount`),
which Undo reverses, unlike writing `null`.

**Rows of data.** Draw each row as `itemMarks(h.li, key, origin, { label })`, and go on
from the element it returns, so that the user can comment on the row, and Undo of an
answer whose `unit` is the key goes to it. `label` is the row's name. `origin` comes from
the input's reading, or is `null` for data the page didn't bind. Then:

- A comment follows its row by `key`, wherever the row moves and whatever its numbers
  become, so make the key say which thing the row is, as a server's name does.
- Where a comment should instead be marked as about earlier data once the row's value
  changes, pass `{ source, value }` for `origin`: the `source` of the reading's `origin`,
  and the row's `valueDigest` from `/runtime/lib/digest.js`, worked out as the data
  arrives rather than in `view`.
- An element that shows one item after another, such as a card with a Next button, needs
  a `.key("card")` of its own, or each item draws a new one and Next loses focus.
- Each part of a row whose words change, such as its count or its note, needs marks of
  its own, with a key such as `room-3/count`. A comment on a few words of a row loses
  its place once new data rewrites those words, while one on a whole part keeps it.
- `c` after a click comments on the whole page, unless the click visibly selects the row.
  Where it does, give a row that isn't a control `tabindex: "-1"`, so that `c` comments
  on it.

An input's reading is `{ value, origin }`, where `value` is `null` until there is data.
Have the view say so, since Leaf shows the user only why a source fails. Declare its
prop as `Schema.optional(InputReading())`, since it is `undefined` where the page binds
nothing. Values are frozen, so copy before you sort. A widget that draws a value late,
as after parsing it, draws it with the `origin` it came with. A widget that shows one
part of a large value exports `select` (`WidgetMeta["select"]`), so that other parts
changing doesn't redraw it.

For a JSON file, declare a contract of your own and run `leaf data set` each time the
file changes, or have `leaf file bind` follow the file. Its contract is `text-document`, a
string or an object with the words in `text`, for the widget to parse. `package check`
draws that contract with a line of prose, so check the widget on a page that binds the
file.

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
