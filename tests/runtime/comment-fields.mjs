/* A comment box's field (records/comment-field.js, `CommentField`) drawn on
   the page as an owner draws it: the owner keeps the words the field edits in the
   field's draft (records/drafts.js), as every owner does, draws the box's send before
   it where it seats it (`SeatedSend`), and hears what else the user asks of it. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import { mountChrome, withKeyboard } from "./chrome-root.mjs";
import {
  CommentField,
  CommentFieldProps,
  SeatedSend,
} from "/runtime/records/comment-field.js";
import { saveDraft } from "/runtime/records/drafts.js";
// The editor every box draws, which the composition root defines on a page.
import "/runtime/annotations/composing/text-field.js";

const Heard = UiSchema.TaggedEnum({ Heard: { event: Schema.Any } });
// The field as its owner draws it, with its send where the owner seats it, telling the
// owner what the user asked of it.
const FieldOwner = Html.component({
  name: "FieldOwner",
  props: CommentFieldProps,
  model: Schema.Null,
  message: Heard,
  events: Heard,
}).make({
  init: () => null,
  update: { Heard: ($, { event }) => $.emit(Heard.Heard({ event })) },
  view: (h) =>
    h.div.children(
      h.props.seated
        ? SeatedSend(h, {
            key: "seated",
            props: h.props,
            onEmit: (event) => Heard.Heard({ event }),
          })
        : null,
      CommentField(h, {
        key: h.props.draft,
        props: h.props,
        onEmit: (event) => Heard.Heard({ event }),
      }),
    ),
});

let fields = 0;
// The field `given` describes, as its owner draws it, telling `hear` what the user asked
// of it: a view drawn with no props, which a keyboard can stand beside (`withKeyboard`).
export const fieldRoot = (given, hear) => {
  const Given = UiAtom.share(given.atom, { name: "FieldProps" });
  const Hear = Command.make(
    `FieldOwner.hear.${++fields}`,
    { args: { event: Schema.Any } },
    ({ event }) => Effect.sync(() => (hear(event), Component.noop)),
  );
  return Html.component({
    name: "FieldRoot",
    model: Schema.Null,
    message: Heard,
    reads: { props: Given },
  }).make({
    init: () => null,
    update: { Heard: ($, { event }) => $.run(Hear.make({ event })) },
    view: (h) =>
      FieldOwner(h, {
        key: "owner",
        props: h.reads.props,
        onEmit: ({ event }) => Heard.Heard({ event }),
      }),
  });
};

/** Draw the field `props` describe in a box on the page, until the test ends or the
 *  box goes (`remove`), beside the keyboard where it is to run its keys (`keys`). Gives
 *  the box, the field's editor and Send as they stand, what the field told its owner
 *  (`heard`), and a way to give it new props (`setProps`), each over those it was drawn
 *  with. */
export function mountField(t, props, keys = false, fixture = null) {
  const box = document.createElement("div");
  document.body.append(box);
  const given = createStateAtom(props);
  /** @type {any[]} */
  const heard = [];
  const root = fieldRoot(given, (event) => {
    heard.push(event);
    if (event._tag === "Edited") saveDraft(given.peek().draft, event.value);
  });
  const view = (fixture?.mountChrome ?? mountChrome)(
    keys ? withKeyboard(root) : root,
    box,
    Atom.make({}),
  );
  let standing = true;
  const remove = () => {
    if (!standing) return;
    standing = false;
    view.close();
    given.dispose();
    box.remove();
  };
  t.after(remove);
  return {
    box,
    heard,
    editor: () => box.querySelector("leaf-text"),
    send: () => box.querySelector(".lf-compose-submit"),
    setProps: (next) => given.set({ ...given.peek(), ...next }),
    committed: () => view.committed(),
    remove,
  };
}

/** The user's edit that leaves `words` in the field's editor, which the editor reports
 *  as its input (text-field.js, `edit`). */
export const type = (editor, words) => editor.edit(words);
