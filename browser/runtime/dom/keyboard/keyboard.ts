/* The one child of the document's root that hears a key.

   `KeyListener` subscribes to the keys the keyboard's reading says run something
   (shown-keys.ts, `Keyboard`), and `CloseRequests` to the platform's request to close
   something; each asks for the command (key-scopes.ts, `askKey`), and its owner, and no
   other, hears it. A click on a control that runs a command of its own scope says that
   command ran, as a press does (`clickedCommands`).

   So a press decides nothing. What it does was settled when the owner last drew or the
   user last moved, and the owner that hears it acts as it would for its button. */
import {
  AtomRegistry,
  Component,
  Effect,
  Html,
  HtmlSubscription,
  Layer,
  Queue,
  Schema,
  Stream,
  Subscription,
  UiSchema,
} from "/vendor/effect.js";
import { contents, registered } from "../../lib/effect-helpers.js";
import { composingKey } from "../../lib/keys.js";
import { scrollMoves, userScrollsDown } from "../../shared/scroll-range.js";
import { isHTML, nativeLayerKind, renderedParent } from "../../shared/shadow-tree.js";
import { MODIFIER_KEYS, scrollsUp } from "../control-selectors.js";
import { focusDestination, onLocationChange } from "../focus.js";
import { deepFocus } from "../focus-targets.js";
import {
  QuickShortcuts,
  bindingEnabledFor,
  latinPress,
  matching,
  pressesOf,
} from "./bindings.js";
import { hearHandedKeys, keepFieldKeys } from "../../base/field-keys.js";
import { coarsePointer } from "../../base/pointer.js";
import { KEY_SCOPE, scopesAround } from "./key-location.js";
import { KeyAddress, KeyBinding, KeyTyped, spokenFor } from "./key-reading.js";
import { AskKey, sayRan } from "./key-scopes.js";
import { Keyboard, keyReading } from "./shown-keys.js";
import { leavesScroll } from "./text-entry.js";

// Whether the browser, left a key that nothing took, would scroll the page behind the
// modal of Leaf's the user is in: the control they are on leaves it the key
// (`leavesScroll`), and no box from focus out to the modal has room to go that way. A
// box's `overscroll-behavior` doesn't stop a key's scroll there in WebKit.
const scrollsBehind = (press: Html.KeyPayload) => {
  const focus = deepFocus();
  if (!leavesScroll(focus, press)) return false;
  const top = scrollsUp(press.key, press.shift) ? -Infinity : Infinity;
  for (let at: Element | null = focus; at; at = renderedParent(at)) {
    if (nativeLayerKind(at) === "modal") return at.hasAttribute(KEY_SCOPE);
    if (userScrollsDown(at) && scrollMoves(at, { top })) return false;
  }
  return false;
};

const ListenerMessage = UiSchema.TaggedEnum({
  PressedKey: { binding: Schema.NullOr(Schema.String), to: KeyAddress },
  // A key held down on a command that runs once, one whose command still waits, or one
  // that would scroll the page behind a modal: the press is Leaf's, so the browser doesn't
  // answer it either, and it does nothing more.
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
   page's listeners in bubble on the document and the window stand after this one, and hear
   only the keys Leaf leaves (`hearing`). */
const KeyListener = Component.define({
  name: "KeyListener",
  props: Schema.Struct({
    bindings: Schema.Array(KeyBinding),
    waits: Schema.Array(Schema.String),
    typed: KeyTyped,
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
}).logic({
  init: () => null,
  update: {
    PressedKey: ($, { binding, to }) => $.run(AskKey.make({ to, binding })),
    HeldKey: ($) => $.model,
  },
  subscriptions: ({
    props: { bindings, waits, typed, misses, printed, spares, quick },
  }) => {
    const table = matching(
      [...shortcuts(bindings), ...waiting(waits)],
      spokenFor(typed),
    );
    const hear = (press: HtmlSubscription.GlobalPayload<Html.KeyPayload>) => {
      const bound = table(press);
      if (!bound && !press.defaultPrevented && !press.composing && scrollsBehind(press))
        return ListenerMessage.HeldKey();
      if (bound || !misses || press.defaultPrevented || press.composing) return bound;
      // A modifier alone is half a press: the Shift that capitalizes G comes ahead of it.
      if (MODIFIER_KEYS.includes(press.key)) return undefined;
      const binding = printedKey(latinPress(press));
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
const CloseRequests = Component.define({
  name: "CloseRequests",
  props: Schema.Struct({ closes: KeyAddress, layers: Schema.Number }),
  model: Schema.Null,
  message: CloseMessage,
}).logic({
  init: () => null,
  update: {
    Requested: ($) => $.run(AskKey.make({ to: $.props.closes, binding: null })),
  },
  subscriptions: ({ props: { layers } }) => [closeRequests(layers)],
});

/* A click on a control that names a command its own scope offers (`data-lf-command`, which
   `ScopeKeys`' `control` part marks) runs that command there, as a key in that scope would,
   so it says it ran as a press does (`sayRan`), with the command's words and whether
   it takes the user somewhere. A control that only asks for a command by its address,
   as a menu row or a tab does, stands in no scope offering it, and `askKey` says it
   ran. */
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
              .input.scopes.filter(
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

/** Hears the page's keys, and draws nothing. A component's `subscriptions` see its
 *  props and not what it reads, so the reading reaches the listener as a prop. Effect UI
 *  draws the components above a listener before it hands the listener a key, so a
 *  key reads the scopes and the user's place as they stand when it is heard: one the
 *  let-go hands over reads from where it left the user
 *  (panel/page-keys/controller.ts). */
export const Keys = Html.component({
  name: "Keys",
  model: Schema.Null,
  message: Schema.Never,
  reads: { keyboard: Keyboard, quick: QuickShortcuts },
}).make({
  init: () => null,
  update: {},
  subscriptions: () => [clickedCommands],
  view: (h) => {
    const { input, reading } = h.reads.keyboard;
    const { bindings, waits, typed, closes, misses } = reading;
    const layers = input.location.around.filter((at) => "layer" in at).length;
    return contents(h, [
      TakingListener(h, {
        key: "keys",
        props: {
          bindings: bindings.filter(({ native }) => !native),
          waits,
          typed,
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
          typed,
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

/** Makes each `.lf-search-input` (lib/controls.js, `searchFieldMarks`) keep its keys with
 *  Leaf once focus lands on it, after the listeners its own view gave it, across open
 *  shadow trees too. On a phone, a Return neither answers puts the keyboard away, which
 *  can cover all the search found: the browser reports the words as changed at that Return.
 *
 *  A press on the field's Clear empties it as the user's own keys would, so its view hears
 *  `input` and nothing else. It puts the user in the field wherever they were, since the
 *  words they type next are for the search, not for a shortcut or a reply box. */
export const searchFieldsLayer = Layer.effectDiscard(
  registered(() => {
    const kept = new WeakSet<HTMLElement>();
    const keep = (node: Element | null) => {
      if (!isHTML(node, "input") || !node.matches(".lf-search-input") || kept.has(node))
        return;
      kept.add(node);
      keepFieldKeys(node);
      node.addEventListener("change", () => {
        if (coarsePointer.matches) node.blur();
      });
    };
    const clear = (event: MouseEvent) => {
      const at = event.composedPath()[0];
      const pressed = at instanceof Element && at.closest(".lf-search-clear");
      const field = pressed && pressed.parentElement?.querySelector("input");
      if (!field) return;
      field.value = "";
      field.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      focusDestination(field, "press");
    };
    // As it goes down, so a page's box that stops clicks from rising leaves × working.
    document.addEventListener("click", clear, true);
    const stop = onLocationChange(keep);
    return () => {
      stop();
      document.removeEventListener("click", clear, true);
    };
  }),
);
