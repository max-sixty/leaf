/* Compiled from key-scopes.ts by build/typescript.mjs; edit that file. */ /* How an owner gives its commands to the keyboard, and hears a press of one.

   An owner says what its commands are now as data (`KeyScope`, key-reading.ts) by drawing
   `KeyScopeRows` beside the element that carries the scope's name (`KEY_SCOPE`), and hears
   a press as an ordinary event, `Pressed`, in the same `update` its controls send to. A
   scope the page may hold many of, such as a thread or an option group, is drawn with
   `KeyScopeHere`, which reports from when the user is first in it.

   Both read two shared keys, which the document's root provides (keyboard.ts), and so does
   each root a view of Leaf's chrome still has to itself (outside-keys.ts): one collects the
   reports, the other shares the last press. A press is a fact with a count, so two presses
   of one key are two, and an owner that mounts after a press never hears it (Effect UI's
   `reads.onChange` starts from the value as the reader binds). The reading of what each
   key does is a third, which no owner needs in order to report, so a focus move redraws
   only the reporters it brings and takes away. */
import {
  Command,
  Component,
  Effect,
  Html,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import { contents } from "../../lib/effect-helpers.js";
import { InKeyScope } from "./key-location.js";
import {
  KeyAddress,
  KeyRow,
  KeyScope,
  checkedScope,
  sameAddress,
} from "./key-reading.js";

/** A press of a command: which, by which key, or null for one asked for without its key. */
export const KeyPress = Schema.Struct({
  count: Schema.Number,
  to: KeyAddress,
  binding: Schema.NullOr(Schema.String),
});


export const KeyPressesMessage = UiSchema.TaggedEnum({
  // A key, a close request or a pick from `?` asked for a command.
  Pressed: { to: KeyAddress, binding: Schema.NullOr(Schema.String) },
});

export const KeyReports = Component.sharedKey({
  name: "KeyReports",
  schema: Schema.Array(KeyScope),
  reports: KeyScope,
});
export const KeyPresses = Component.sharedKey({
  name: "KeyPresses",
  schema: Schema.NullOr(KeyPress),
  message: KeyPressesMessage,
  receives: ["Pressed"],
});

/** The row a press names among `scopes`, the first that has it, or none where the press
 *  is another owner's or its owner offers the command as no longer running, as a control
 *  disabled since the press was asked for. */
export const pressedRow = ({ to }          , ...scopes                     ) => {
  for (const { scope, of, rows } of scopes)
    for (const row of rows)
      if (row.does === "runs" && sameAddress(to, { scope, of, command: row.command }))
        return row;
  return undefined;
};

/** The event with which a command's run ends, which the interaction log records and the
 *  suite's shift watch reads. */
export const COMMAND_INVOKED = "lf-command-invoked"                                 ;

/** Say a command ran (`COMMAND_INVOKED`). */
export const sayRan = (row        , binding               ) =>
  void document.dispatchEvent(
    new window.CustomEvent(COMMAND_INVOKED, {
      detail: {
        id: row.command,
        title: row.title,
        description: row.description ?? "",
        binding: binding ?? undefined,
        travels: row.travels ?? false,
      },
    }),
  );
/** Say that a view's command ran, as its press reaches the view (keyboard.ts,
 *  `PressedKeys`): said there rather than by the view, since a press that takes the user
 *  out of the view's scope ends the view's reporter in the same flush. */
export const SayRan = Command.make(
  "Keyboard.ran",
  { args: { row: KeyRow, binding: Schema.NullOr(Schema.String) } },
  ({ row, binding }) =>
    Effect.sync(() => {
      sayRan(row, binding);
      return Component.noop;
    }),
);

const KeyScopeEvents = UiSchema.TaggedEnum({
  /** The user pressed the owner's command, by `binding` or by picking it. */
  Pressed: { command: Schema.String, binding: Schema.NullOr(Schema.String) },
});
const RowsMessage = UiSchema.TaggedEnum({
  HeardPress: { press: KeyPress },
});
const KeyScopeProps = Schema.Struct({ scope: KeyScope });

/** Reports an owner's commands while the owner draws it, and tells the owner each press of
 *  one. It draws nothing.
 *
 *  The scope is checked as the owner gives it (key-reading.ts, `checkedScope`), once for
 *  each value: one that can't be read fails this reporter alone. The keyboard asks every
 *  reporter for its report again whenever one changes, so the report is the scope as it
 *  stands. */
export const KeyScopeRows = Html.component({
  name: "KeyScopeRows",
  props: KeyScopeProps,
  model: Schema.Null,
  message: RowsMessage,
  events: KeyScopeEvents,
  reads: {
    reports: { provider: KeyReports, report: (_model, { scope }) => scope },
    pressed: {
      provider: KeyPresses,
      onChange: (press) => (press ? RowsMessage.HeardPress({ press }) : undefined),
    },
  },
}).make({
  init: ($) => {
    checkedScope($.props.scope);
    return null;
  },
  onPropsChange: ({ scope }) => void checkedScope(scope),
  update: {
    HeardPress: ($, { press }) => {
      const row = pressedRow(press, $.props.scope);
      if (!row) return $.model;
      const { command } = row;
      return $.emit(KeyScopeEvents.Pressed({ command, binding: press.binding }));
    },
  },
  view: (h) => contents(h, []),
});

const HereMessage = UiSchema.TaggedEnum({
  Moved: {},
  Heard: { pressed: KeyScopeEvents },
});
/** `KeyScopeRows` for a scope the page may hold many of: it reports from when the user is
 *  first in the element carrying the scope's name, so a key reaches only the scopes the
 *  user has been in. It then goes on reporting, since taking the reporter out and putting
 *  it back would swap an empty text node each time, which Firefox answers by restyling the
 *  first element after it, as large as a whole widget. */
export const KeyScopeHere = Html.component({
  name: "KeyScopeHere",
  props: KeyScopeProps,
  // Whether the user has come or gone.
  model: Schema.Boolean,
  message: HereMessage,
  events: KeyScopeEvents,
  reads: {
    here: {
      provider: InKeyScope,
      select: (_model, { scope }) => scope.scope,
      onChange: () => HereMessage.Moved(),
    },
  },
}).make({
  init: () => false,
  update: {
    Moved: () => true,
    Heard: ($, { pressed }) => $.emit(pressed),
  },
  view: (h, moved) =>
    contents(h, [
      moved || h.reads.here
        ? KeyScopeRows(h, {
            props: h.props,
            onEmit: { Pressed: (pressed) => HereMessage.Heard({ pressed }) },
          })
        : null,
    ]),
});
