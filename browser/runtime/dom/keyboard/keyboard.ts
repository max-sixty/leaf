/* The keyboard: what the document's root hosts for every owner that gives it commands
   (key-scopes.ts), and the one child that hears a key.

   `Keyboard` folds the scopes reported and where the user is into one reading
   (`readKeys`), which every reader of the keys takes from it, and `Keys` folds the same
   reads as it draws the listeners, so a key reaches the reading as it stands when the key
   is heard. `KeyListener` subscribes to the keys that reading says run something, and
   `CloseRequests` to the platform's request to close something; each tells `KeyPresses`
   which command was asked for, and its owner, and no other, takes it from there. A click
   on a control that runs a command of its own scope says that command ran, as a press
   does (`clickedCommands`).

   So a press decides nothing. What it does was settled when the owner last drew or the
   user last moved, and the owner that hears it acts as it would for its button. */
import {
  AtomRegistry,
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
import { composingKey } from "../../lib/keys.js";
import { offlineInteractive } from "../../state/context.js";
import { MODIFIER_KEYS } from "../control-selectors.js";
import { requestedClose } from "../focus.js";
import { QuickShortcuts, bindingEnabledFor, pressesOf } from "./bindings.js";
import { hearHandedKeys } from "../../base/field-keys.js";
import { KeyLocationShare, scopesAround } from "./key-location.js";
import {
  KeyAddress,
  KeyInput,
  KeyReading,
  KeyScope,
  KeyBinding,
  readKeys,
  type KeyLocation,
} from "./key-reading.js";
import {
  FiledPresses,
  KeyPress,
  KeyPresses,
  KeyPressesMessage,
  KeyReports,
  SayRan,
  ScopesHere,
  pressedRow,
  sayRan,
} from "./key-scopes.js";
import { AskedOutside, OutsideScopes, TellOutside } from "./outside-keys.js";
import { KeyboardMirror, keyReading } from "./shown-keys.js";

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

/** What the reading is folded from: the scopes reported and filed, where the user is, and
 *  whether the printed keys are on. */
const readFrom = {
  scopes: KeyReports,
  here: ScopesHere,
  outside: OutsideScopes,
  location: KeyLocationShare,
  quick: QuickShortcuts,
};
const readingOf = ({
  scopes,
  here,
  outside,
  location,
  quick,
}: {
  scopes: readonly KeyScope[];
  here: readonly KeyScope[];
  outside: readonly KeyScope[];
  location: KeyLocation;
  quick: boolean;
}) => {
  const reported = [...scopes, ...here, ...outside];
  // An exported page keeps the keys of what it shows, a widget's or an element's, and
  // none of the page's or the chrome's, whose commands need the live page.
  const input = {
    location,
    scopes: offlineInteractive
      ? reported.filter(({ stands }) => stands === "around")
      : reported,
  };
  return { input, reading: readKeys(input, quick) };
};

/** What each key does now, with what it was read from. It keeps no state. */
export const Keyboard = Component.define({
  name: "Keyboard",
  model: Schema.Null,
  message: Schema.Never,
  reads: readFrom,
  shares: { value: ({ reads }) => readingOf(reads) },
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
    reported: KeyReports,
    here: ScopesHere,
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
    // A view's command says it ran here, from its row as the view reported it. A row with
    // a key of its own and a door (`through`) is the copy a door's scope offers of a row
    // its owner reports with none, as Go-to's `g T` is: its press goes on to that row,
    // which says it ran.
    Pressed: ($, { to, binding }) => {
      const press = { count: ($.model?.count ?? 0) + 1, to, binding };
      const row = pressedRow(press, ...$.reads.reported, ...$.reads.here);
      const told = $.set(press)
        .run(TellOutside.make({ press }))
        .run(FiledPresses.set(to.scope, press));
      return row && !(row.through && row.keys.length)
        ? told.run(SayRan.make({ row, binding }))
        : told;
    },
  },
});

/** The keyboard's state, for the document's root to host (document-root.ts). */
export const keyboardProviders = [ReportedKeys, Keyboard, PressedKeys] as const;

// ---------------------------------------------------------------------------
// Hearing a key
// ---------------------------------------------------------------------------

const ListenerMessage = UiSchema.TaggedEnum({
  PressedKey: { binding: Schema.NullOr(Schema.String), to: KeyAddress },
  // A key held down on a command that runs once, or one whose command still waits: the
  // press is Leaf's, so the browser doesn't answer it either, and it does nothing more.
  HeldKey: {},
});

// The reading has already weighed the field the user types in and the modal around them
// (key-reading.ts), so every row it binds runs there.
const THERE = { whileTyping: true, whileModal: true };
const waiting = (waits: readonly string[]) =>
  waits.flatMap(pressesOf).flatMap((press) =>
    [false, true].map((repeat) => ({
      ...press,
      ...THERE,
      repeat,
      message: ListenerMessage.HeldKey(),
    })),
  );
// Escape's last step is the close request's to ask for (`CloseRequests`), so no key has it.
const shortcuts = (bindings: readonly KeyBinding[]) =>
  bindings
    .filter(({ last }) => !last)
    .flatMap(({ binding, repeat, to }) =>
      pressesOf(binding).flatMap((press) => {
        const message = ListenerMessage.PressedKey({ binding, to });
        const there = { ...press, ...THERE };
        return [
          { ...there, message },
          {
            ...there,
            repeat: true,
            message: repeat ? message : ListenerMessage.HeldKey(),
          },
        ];
      }),
    );

// A printed key, as a binding names it, for the command that takes misses: a letter in its
// lower case with the Shift that made it, any other character as it is. Null for any
// other key, which a miss names no binding for.
const printedKey = ({ key, shift, ctrl, meta, alt }: Html.KeyPayload) => {
  if ([...key].length !== 1 || ctrl || meta || alt) return null;
  const letter = key.toLowerCase() !== key.toUpperCase();
  return letter ? `${shift ? "Shift+" : ""}${key.toLowerCase()}` : key;
};

/* Hears the keys the reading binds where Effect UI hears a key, on the document after
   the focused element and everything around it have had it, and a key handed over from
   short of the document (base/field-keys.ts, `handKey`) in the same dispatch. A page's
   own listener around the focused element, `body` among them, hears a key aimed at the
   page's content first, and one it prevents runs nothing of Leaf's. Leaf runs a page's
   scripts once it has drawn the page (records/leaf-root.ts, `runHeadScripts`), so the
   page's listeners on the document and the window stand after this one, and hear only the
   keys Leaf leaves (`hearing`). */
const KeyListener = Html.component({
  name: "KeyListener",
  props: Schema.Struct({
    bindings: Schema.Array(KeyBinding),
    waits: Schema.Array(Schema.String),
    misses: Schema.NullOr(KeyAddress),
    // Which keys no row binds this listener hears as misses: the printed ones and Enter,
    // which it keeps from the browser, or every other, which the browser answers as well.
    // The command may hand the user back to a button that the same Enter would press.
    printed: Schema.Boolean,
    // The keys the focused control answers itself, as Space presses a button, which a
    // miss leaves to it.
    spares: Schema.Array(Schema.String),
    // A printed miss stands in for a printed key no row binds, so the quick shortcuts
    // preference that turns off printed bindings turns off those misses too.
    quick: Schema.Boolean,
  }),
  model: Schema.Null,
  message: ListenerMessage,
}).make({
  init: () => null,
  update: {
    PressedKey: ($, { binding, to }) =>
      $.send(KeyPresses, KeyPressesMessage.Pressed({ binding, to })),
    HeldKey: ($) => $.model,
  },
  subscriptions: ({ props: { bindings, waits, misses, printed, spares, quick } }) => {
    const table = HtmlKeyboard.shortcuts([...shortcuts(bindings), ...waiting(waits)]);
    const hear = (press: HtmlSubscription.GlobalPayload<Html.KeyPayload>) => {
      const bound = table(press);
      if (bound || !misses || press.defaultPrevented || press.composing) return bound;
      // A modifier alone is half a press: the Shift that capitalizes G comes ahead of it.
      if (MODIFIER_KEYS.includes(press.key)) return undefined;
      const binding = printedKey(press);
      if (
        (binding !== null || press.key === "Enter") !== printed ||
        spares.includes(binding ?? press.key) ||
        (binding !== null && !bindingEnabledFor(binding, quick))
      )
        return undefined;
      return press.repeat
        ? ListenerMessage.HeldKey()
        : ListenerMessage.PressedKey({ binding, to: misses });
    };
    return [HtmlSubscription.onDocument("keydown", hear, { preventDefault: true })];
  },
  view: (h) => contents(h, []),
});
/* The host's own source, with the keys handed over from short of the document heard as a
   key on the document is. A `native` listener takes its keys and leaves the browser its
   own answer as well, as Tab goes on from a list a command closes. A key the taking
   listener takes stops there, short of the `native` one after it and of the page's.
   A row's command runs after the listener returns, and Firefox's Tab doesn't go on
   from a node focused that late, as Chromium's does, so the command of a `native` row
   leaves focus where the browser's answer starts. */
const hearing = (native: boolean) =>
  KeyListener.pipe(
    Component.provide(
      Layer.effect(
        HtmlSubscription.GlobalEvents,
        Effect.gen(function* () {
          const host = yield* HtmlSubscription.GlobalEvents;
          return {
            listen: (target, event, options, listener) => {
              const on: EventTarget = target === "document" ? document : window;
              let pressed: Event | null = null;
              // `listen` hands over a payload, not the event, which `note` holds to stop.
              const note = (heard: Event) => void (pressed = heard);
              on.addEventListener(event, note, options);
              const off = host.listen(target, event, options, (payload, prevent) => {
                const press = pressed;
                pressed = null;
                listener(payload, () => {
                  if (native) return;
                  prevent();
                  press?.stopImmediatePropagation();
                });
              });
              const offHanded = hearHandedKeys(listener, native);
              return () => {
                on.removeEventListener(event, note, options);
                off();
                offHanded();
              };
            },
          } satisfies HtmlSubscription.GlobalEvents;
        }),
      ),
    ),
  );
const TakingListener = hearing(false);
const NativeListener = hearing(true);

/* The platform's close request: Android's back gesture, or an Escape that no listener on
   the page prevented (HTML, "Close requests and close watchers"). Every step Escape has can
   be taken this way, and its last is taken no other: letting go of a control of the page's
   waits for the page's own listeners, wherever and whenever they were added, since a popup
   may hear Escape on the window and keep focus on its trigger.

   While Escape has a step of Leaf's to take, `CloseRequests` holds one `CloseWatcher`, and
   its close asks for that step. The browser closes the newest watcher first, and its own
   modals and popovers hold watchers of theirs, so `layers` starts it again above a layer
   that has opened since. A watcher that closed is spent, so another stands at once.

   Safari has no `CloseWatcher` before 27.3. There Leaf listens for that Escape on the
   window, so a listener the page adds to the window later hears it after Leaf. */
const CloseMessage = UiSchema.TaggedEnum({ Requested: {} });
const closeRequests = (layers: number) =>
  Subscription.make("close-requests", layers, () =>
    Stream.callback<(typeof CloseMessage)["Type"]>((queue) => {
      const ask = () => Queue.offerUnsafe(queue, CloseMessage.Requested());
      if (!("CloseWatcher" in window))
        return Effect.acquireRelease(
          Effect.sync(() => {
            const hear = (event: KeyboardEvent) => {
              if (event.key !== "Escape" || event.defaultPrevented) return;
              if (event.repeat || composingKey(event)) return;
              event.preventDefault();
              ask();
            };
            window.addEventListener("keydown", hear);
            return hear;
          }),
          (hear) => Effect.sync(() => window.removeEventListener("keydown", hear)),
        );
      const hold = (): CloseWatcher => {
        const watcher = new window.CloseWatcher();
        watcher.addEventListener("close", () => {
          held = hold();
          requestedClose();
          ask();
        });
        return watcher;
      };
      let held: CloseWatcher;
      return Effect.acquireRelease(
        Effect.sync(() => void (held = hold())),
        () => Effect.sync(() => held.destroy()),
      );
    }),
  );
const CloseRequests = Html.component({
  name: "CloseRequests",
  props: Schema.Struct({ closes: KeyAddress, layers: Schema.Number }),
  model: Schema.Null,
  message: CloseMessage,
}).make({
  init: () => null,
  update: {
    Requested: ($) =>
      $.send(
        KeyPresses,
        KeyPressesMessage.Pressed({ binding: null, to: $.props.closes }),
      ),
  },
  subscriptions: ({ props: { layers } }) => [closeRequests(layers)],
  view: (h) => contents(h, []),
});

/* A click on a control that names a command its own scope offers (`data-lf-command`, which
   `ScopeKeys`' `control` part marks) runs that command there, as a key in that scope would,
   so it says it ran as a press does (`sayRan`), with the command's words and whether
   it takes the user somewhere. A control that only asks for a command by its address,
   as a menu row or a tab does, stands in no scope offering it, and its press says it
   ran where it reaches the owner. */
const KEY_COMMAND = "data-lf-command";
const clickedCommands: Subscription.Subscription<never, AtomRegistry.AtomRegistry> =
  Subscription.make("clicked-commands", [], () =>
    Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* AtomRegistry.AtomRegistry;
        let pending: { event: Event; ran: () => void } | null = null;
        const heard = (event: MouseEvent) => {
          pending = null;
          if (event.defaultPrevented || event.button !== 0) return;
          const control = event
            .composedPath()
            .find(
              (node): node is Element =>
                node instanceof Element && node.hasAttribute(KEY_COMMAND),
            );
          if (
            !control ||
            (control as HTMLButtonElement).disabled ||
            control.getAttribute("aria-disabled") === "true"
          )
            return;
          const command = control.getAttribute(KEY_COMMAND);
          const names = scopesAround(control);
          const offered = () =>
            keyReading((atom) => registry.get(atom))
              ?.input.scopes.filter(
                ({ stands, scope }) => stands === "around" && names.has(scope),
              )
              .flatMap(({ rows }) => rows)
              .find((one) => one.command === command && one.does === "runs");
          // Capture the row before the click can change it (Resolve to Reopen).
          // Firefox can deliver focus and click together on a tap. A scope just
          // entered reports its rows in the flush that focus queued.
          const before = offered();
          pending = {
            event,
            ran: () => {
              const row = before ?? offered();
              if (row) sayRan(row, null);
            },
          };
        };
        const ran = (event: MouseEvent) => {
          if (pending?.event !== event) return;
          queueMicrotask(pending.ran);
          pending = null;
        };
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            document.addEventListener("click", heard, { capture: true });
            document.addEventListener("click", ran);
          }),
          () =>
            Effect.sync(() => {
              document.removeEventListener("click", heard, { capture: true });
              document.removeEventListener("click", ran);
            }),
        );
        return yield* Effect.never;
      }),
    ).pipe(Stream.fromEffect, Stream.drain),
  );

const KeysMessage = UiSchema.TaggedEnum({
  ReadKeys: { input: KeyInput, reading: KeyReading },
});
/** Hears the page's keys, from a reading it folds as it draws from what `Keyboard` reads.
 *  A component's `subscriptions` see its props and not what it reads, so the reading
 *  reaches the listener as a prop. Effect UI draws the components above a listener
 *  before it hands the listener a key, and a provider the root hosts is not among them,
 *  so the listener reads the scopes and the user's place as they stand when the key is
 *  heard: a key the let-go hands over reads from where it left the user
 *  (panel/page-keys/controller.ts). Every other reader takes `Keyboard`'s, through the
 *  mirror or `reads`. */
export const Keys = Html.component({
  name: "Keys",
  model: Schema.Null,
  message: KeysMessage,
  reads: {
    ...readFrom,
    keyboard: { provider: Keyboard, onChange: (value) => KeysMessage.ReadKeys(value) },
  },
}).make({
  init: () => null,
  update: {
    ReadKeys: ($, { input, reading }) => $.run(KeyboardMirror.set({ input, reading })),
  },
  subscriptions: () => [clickedCommands],
  view: (h) => {
    const { input, reading } = readingOf(h.reads);
    const { bindings, waits, closes, misses } = reading;
    const layers = input.location.around.filter((at) => "layer" in at).length;
    return contents(h, [
      TakingListener(h, {
        key: "keys",
        props: {
          bindings: bindings.filter(({ native }) => !native),
          waits,
          misses,
          printed: true,
          spares: input.location.control.presses,
          quick: h.reads.quick,
        },
      }),
      NativeListener(h, {
        key: "native",
        props: {
          bindings: bindings.filter(({ native }) => native),
          waits: [],
          misses,
          printed: false,
          spares: input.location.control.presses,
          quick: h.reads.quick,
        },
      }),
      closes && CloseRequests(h, { key: "closes", props: { closes, layers } }),
    ]);
  },
});
