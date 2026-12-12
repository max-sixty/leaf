/* Compiled from keyboard.ts by build/typescript.mjs; edit that file. */ /* The keyboard: what the document's root hosts for every owner that gives it commands
   (key-scopes.ts), and the one child that hears a key.

   `Keyboard` folds the scopes reported and where the user is into one reading
   (`readKeys`), which every reader of the keys takes from it. `KeyListener` subscribes to
   the keys that reading says run something, and tells `KeyPresses` which command was
   asked for; its owner, and no other, takes it from there.

   So a press decides nothing. What it does was settled when the owner last drew or the
   user last moved, and the owner that hears it acts as it would for its button. */
import {
  Component,
  Effect,
  Html,
  HtmlKeyboard,
  HtmlSubscription,
  Layer,
  Queue,
  Schema,
  Stream,
  Subscription,
  UiSchema,
} from "/vendor/effect-ui.js";
import { contents } from "../../lib/effect-helpers.js";
import { nextFrame } from "../../lib/frame-pass.js";
import { QuickShortcuts, parsed } from "./bindings.js";
import { keyEvents } from "./key-events.js";
import { KeyLocationShare } from "./key-location.js";
import {
  KeyAddress,
  KeyInput,
  KeyReading,
  KeyScope,
  readKeys,

} from "./key-reading.js";
import { KeyPress, KeyPresses, KeyPressesMessage, KeyReports } from "./key-scopes.js";
import {
  AskedOutside,
  KeyboardMirror,
  OutsideScopes,
  TellOutside,
} from "./outside-keys.js";

/** The scopes owners report, while they report them. */
const ReportedKeys = Component.define({
  name: "KeyReports",
  model: Schema.Null,
  message: Schema.Never,
  shares: {
    key: KeyReports,
    schema: Schema.Array(KeyScope),
    value: ({ collected }) => collected,
    collects: { schema: KeyScope },
  },
}).make({ init: () => null, update: {} });

/** The last command asked for. */
const PressedKeys = Component.define({
  name: "KeyPresses",
  model: Schema.NullOr(KeyPress),
  message: KeyPressesMessage,
  reads: {
    asked: {
      provider: AskedOutside,
      onChange: (asked) => (asked ? KeyPressesMessage.Pressed(asked) : undefined),
    },
  },
  shares: {
    key: KeyPresses,
    schema: Schema.NullOr(KeyPress),
    value: ({ model }) => model,
    receives: ["Pressed"],
  },
  // A press belongs to the visit it happened in.
  restore: false,
}).make({
  init: () => null,
  update: {
    Pressed: ($, { to, binding }) => {
      const press = { count: ($.model?.count ?? 0) + 1, to, binding };
      return $.set(press).run(TellOutside.make({ press }));
    },
  },
});

/** What each key does now, with what it was read from. It keeps no state. */
export const Keyboard = Component.define({
  name: "Keyboard",
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    scopes: KeyReports,
    outside: OutsideScopes,
    location: KeyLocationShare,
    quick: QuickShortcuts,
  },
  shares: {
    value: ({ reads: { scopes, outside, location, quick } }) => {
      const input = { location, scopes: [...scopes, ...outside] };
      return { input, reading: readKeys(input, quick) };
    },
  },
}).make({ init: () => null, update: {} });

/** The keyboard's state, for the document's root to host (document-root.ts). */
export const keyboardProviders = [ReportedKeys, PressedKeys, Keyboard]         ;

// ---------------------------------------------------------------------------
// Hearing a key
// ---------------------------------------------------------------------------

const ListenerMessage = UiSchema.TaggedEnum({
  PressedKey: { binding: Schema.String, to: KeyAddress },
  // A key held down on a command that runs once: the press is Leaf's, so the browser
  // doesn't answer it either, and it does nothing more.
  HeldKey: {},
  RequestedClose: {},
});

// The presses that make a binding, as Effect UI matches one: an exact character, where
// Caps Lock writes the other case of a letter and Shift says which letter was meant.
const pressesOf = (binding        ) => {
  const { key, mods } = parsed(binding);
  const shift = mods.includes("Shift");
  const modifiers = {
    ...(mods.includes("Mod") && { mod: true }),
    ...(mods.includes("Alt") && { alt: true }),
  };
  const [lower, upper] = [key.toLowerCase(), key.toUpperCase()];
  if (key.length === 1 && lower !== upper)
    return [lower, upper].map((letter) => ({ key: letter, shift, ...modifiers }));
  // A named key says its Shift; the layout decides whether a symbol needs one.
  return key.length > 1 || key === " "
    ? [{ key, shift, ...modifiers }]
    : [{ key, ...modifiers }];
};
const shortcuts = (bindings                       ) =>
  bindings.flatMap(({ binding, repeat, to }) =>
    pressesOf(binding).flatMap((press) => {
      const message = ListenerMessage.PressedKey({ binding, to });
      return [
        { ...press, message },
        {
          ...press,
          repeat: true,
          message: repeat ? message : ListenerMessage.HeldKey(),
        },
      ];
    }),
  );

/* The platform's close request, which Android's back gesture makes, as does an Escape no
   listener canceled (HTML, "Close requests and close watchers"). While Escape has a step
   of Leaf's to take, the listener holds one `CloseWatcher`, and its close asks for that
   step. The browser closes the newest watcher first, and its own modals and popovers hold
   watchers of theirs, so `layers` starts it again above a layer that has opened since. A
   watcher that closed is spent: another stands once the step it asked for has drawn, where
   there is still one to take. Safari has no `CloseWatcher`. */
const closeRequests = (layers        ) =>
  Subscription.make("close-requests", layers, () =>
    Stream.callback                                  ((queue) =>
      Effect.gen(function* () {
        if (!("CloseWatcher" in window)) return;
        let held                      = null;
        const hold = () => {
          held = new window.CloseWatcher();
          held.addEventListener("close", () => {
            Queue.offerUnsafe(queue, ListenerMessage.RequestedClose());
            nextFrame(() => held && hold());
          });
        };
        yield* Effect.acquireRelease(Effect.sync(hold), () =>
          Effect.sync(() => {
            held?.destroy();
            held = null;
          }),
        );
      }),
    ),
  );

const KeyListener = Html.component({
  name: "KeyListener",
  props: Schema.Struct({
    reading: KeyReading,
    layers: Schema.Number,
    // Whether it hears the keys the browser answers too, and leaves it their defaults.
    native: Schema.Boolean,
  }),
  model: Schema.Null,
  message: ListenerMessage,
})
  .make({
    init: () => null,
    update: {
      PressedKey: ($, { binding, to }) =>
        $.send(KeyPresses, KeyPressesMessage.Pressed({ binding, to })),
      HeldKey: ($) => $.model,
      RequestedClose: ($) => {
        const { closes } = $.props.reading;
        return closes
          ? $.send(KeyPresses, KeyPressesMessage.Pressed({ binding: null, to: closes }))
          : $.model;
      },
    },
    subscriptions: ({ props: { reading, layers, native } }) => [
      HtmlSubscription.onDocument(
        "keydown",
        HtmlKeyboard.shortcuts(
          shortcuts(reading.bindings.filter((binding) => binding.native === native)),
        ),
        { preventDefault: !native },
      ),
      !native && reading.closes && closeRequests(layers),
    ],
    view: (h) => contents(h, []),
  })
  .pipe(Component.provide(Layer.succeed(HtmlSubscription.GlobalEvents, keyEvents)));

const KeysMessage = UiSchema.TaggedEnum({
  ReadKeys: { input: KeyInput, reading: KeyReading },
});
/** Hears the page's keys from the reading the keyboard shares. A component's
 *  `subscriptions` see its props and not what it reads, so the reading reaches the
 *  listener as a prop. */
export const Keys = Html.component({
  name: "Keys",
  model: Schema.Null,
  message: KeysMessage,
  reads: {
    keyboard: { provider: Keyboard, onChange: (value) => KeysMessage.ReadKeys(value) },
  },
}).make({
  init: () => null,
  update: {
    ReadKeys: ($, { input, reading }) => $.run(KeyboardMirror.set({ input, reading })),
  },
  view: (h) => {
    const { input, reading } = h.reads.keyboard;
    const layers = input.location.around.filter((at) => "layer" in at).length;
    return contents(
      h,
      [false, true].map((native) =>
        KeyListener(h, { key: String(native), props: { reading, layers, native } }),
      ),
    );
  },
});
