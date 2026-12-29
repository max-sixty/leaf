/* The shared modal `<dialog>` shell (`records/dialog-opening.js`): `modalDialog`
   wires the native modal attributes, `cancel` interception, `close` and `keepPlace` on
   the `<dialog>` element; `dialogSlot` hosts one keyed instance per standing opening and
   leaves newer or navigation-ended openings untouched. */
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import {
  Atom,
  Effect,
  Exit,
  Html,
  Schema,
  Scope,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { documentContextFor } from "/runtime/base/document-context.js";
import { mountRoot } from "/runtime/readings/effect-root.js";
import {
  CaretSchema,
  DialogEvents,
  EntryPlaceSchema,
  dialogSlot,
  keepPlace,
  modalDialog,
} from "/runtime/records/dialog-opening.js";

const TestOpeningSchema = Schema.Struct({
  key: Schema.Number,
  place: EntryPlaceSchema,
  query: Schema.String,
  caret: Schema.NullOr(CaretSchema),
  ended: Schema.Boolean,
});
const TestMessage = UiSchema.TaggedEnum({
  Dismissed: {},
  Closed: {},
});

const mountSlot = async (Slot) => {
  const scope = Scope.makeUnsafe();
  const host = document.createElement("div");
  document.body.append(host);
  Effect.runSync(
    mountRoot(Slot, {}, host, { key: "dialog-slot-test" }).pipe(
      Effect.provideContext(documentContextFor(document)),
      Scope.provide(scope),
    ),
  );
  await setImmediate();
  return {
    host,
    dispose: () => {
      Effect.runSync(Scope.close(scope, Exit.void));
      host.remove();
    },
  };
};

const withNavigationEntry = (t, key) => {
  const previous = window.navigation.currentEntry;
  const setEntry = (nextKey) => {
    window.navigation.currentEntry = {
      ...previous,
      key: nextKey,
    };
  };
  setEntry(key);
  t.after(() => {
    window.navigation.currentEntry = previous;
  });
  return {
    moveTo: (nextKey) => {
      setEntry(nextKey);
      window.navigation.dispatchEvent(new Event("currententrychange"));
    },
    sameEntryChange: () => {
      window.navigation.dispatchEvent(new Event("currententrychange"));
    },
  };
};

const makeHarness = (onDismiss) => {
  const opening = Atom.make(null).pipe(Atom.keepAlive);
  const DialogRef = Html.ref("TestDialog.dialog", "dialog");
  const SearchRef = Html.ref("TestDialog.search", "input");
  const KeepPlace = keepPlace("TestDialog.place", opening, {
    search: SearchRef,
    end: (current, { query, caret }) =>
      query ? { ...current, query, caret, ended: true } : null,
  });
  const Dialog = Html.component({
    name: "TestDialog",
    props: Schema.Struct({ opening: TestOpeningSchema }),
    model: Schema.Struct({ closing: Schema.Boolean }),
    message: TestMessage,
    events: DialogEvents,
  }).make({
    init: () => ({ closing: false }),
    update: {
      Dismissed: ($) => {
        onDismiss?.();
        return $.evolve({ closing: true });
      },
      Closed: ($) => $.emit(DialogEvents.RequestedClose()),
    },
    view: (h, { closing }) =>
      modalDialog(h, {
        ref: DialogRef,
        className: "lf-test-dialog",
        label: "Test dialog",
        scope: "test-dialog",
        open: !closing,
        onCancel: TestMessage.Dismissed(),
        onClose: TestMessage.Closed(),
        place: KeepPlace({ key: h.props.opening.key }),
      }).children(
        h.input.ref(SearchRef).attr("type", "search").value(h.props.opening.query),
      ),
  });
  const Slot = dialogSlot("TestOpening", opening, Dialog);
  return { opening, Slot };
};

test("modalDialog wires native modal shell attributes, cancel interception, and close clearing", async () => {
  let dismissed = 0;
  const { opening, Slot } = makeHarness(() => {
    dismissed += 1;
  });
  const { host, dispose } = await mountSlot(Slot);
  try {
    assert.equal(host.querySelector("dialog"), null);
    documentRuntime.registry.set(opening, {
      key: 1,
      place: "only",
      query: "",
      caret: null,
      ended: false,
    });
    await setImmediate();
    const dialog = host.querySelector("dialog");
    assert.ok(dialog instanceof HTMLDialogElement);
    assert.equal(dialog.className, "lf-ui lf-test-dialog");
    assert.equal(dialog.getAttribute("aria-label"), "Test dialog");
    assert.equal(dialog.getAttribute("closedby"), "any");
    assert.equal(dialog.getAttribute("data-lf-key-scope"), "test-dialog");
    assert.equal(dialog.open, true);

    const cancel = new Event("cancel", { cancelable: true });
    dialog.dispatchEvent(cancel);
    assert.equal(cancel.defaultPrevented, true);
    assert.equal(dismissed, 1);
    await setImmediate();
    // `.modal(false)` closed the native dialog and `close` cleared the opening atom.
    assert.equal(documentRuntime.registry.get(opening), null);
    assert.equal(host.querySelector("dialog"), null);
  } finally {
    documentRuntime.registry.set(opening, null);
    dispose();
  }
});

test("dialogSlot mounts a fresh keyed dialog per opening and ignores stale closes", async () => {
  const { opening, Slot } = makeHarness();
  const { host, dispose } = await mountSlot(Slot);
  try {
    documentRuntime.registry.set(opening, {
      key: 1,
      place: "only",
      query: "first",
      caret: null,
      ended: false,
    });
    await setImmediate();
    const first = host.querySelector("dialog");
    assert.ok(first instanceof HTMLDialogElement);

    // Replacing with a newer opening mounts a distinct `<dialog>` instance.
    documentRuntime.registry.set(opening, {
      key: 2,
      place: "only",
      query: "second",
      caret: null,
      ended: false,
    });
    await setImmediate();
    const second = host.querySelector("dialog");
    assert.ok(second instanceof HTMLDialogElement);
    assert.notEqual(second, first);

    // A stale close from the first instance cannot clear the second opening.
    first.dispatchEvent(new Event("close"));
    await setImmediate();
    assert.equal(documentRuntime.registry.get(opening)?.key, 2);
    assert.equal(host.querySelector("dialog"), second);

    // An `ended` opening renders no dialog.
    documentRuntime.registry.set(opening, {
      key: 2,
      place: "only",
      query: "kept",
      caret: null,
      ended: true,
    });
    await setImmediate();
    assert.equal(host.querySelector("dialog"), null);
  } finally {
    documentRuntime.registry.set(opening, null);
    dispose();
  }
});

test("keepPlace on the dialog closes on navigation change, keeps search words, and ignores same-entry updates", async (t) => {
  const nav = withNavigationEntry(t, "entry-1");
  const { opening, Slot } = makeHarness();
  const { host, dispose } = await mountSlot(Slot);
  try {
    documentRuntime.registry.set(opening, {
      key: 1,
      place: "entry-1",
      query: "",
      caret: null,
      ended: false,
    });
    await setImmediate();
    const dialog = host.querySelector("dialog");
    const input = host.querySelector("input");
    assert.ok(dialog instanceof HTMLDialogElement);
    assert.ok(input instanceof HTMLInputElement);

    input.value = "search words";
    input.setSelectionRange(2, 6, "backward");

    // Same entry key (replaceState / updateCurrentEntry) leaves the dialog standing.
    nav.sameEntryChange();
    await setImmediate();
    assert.equal(dialog.open, true);
    assert.equal(documentRuntime.registry.get(opening)?.ended, false);

    // Moving to another entry closes the dialog and preserves words + caret on `ended`.
    nav.moveTo("entry-2");
    await setImmediate();
    assert.equal(dialog.open, false);
    assert.deepEqual(documentRuntime.registry.get(opening), {
      key: 1,
      place: "entry-1",
      query: "search words",
      caret: [2, 6, "backward"],
      ended: true,
    });
    assert.equal(host.querySelector("dialog"), null);
  } finally {
    documentRuntime.registry.set(opening, null);
    dispose();
  }
});
