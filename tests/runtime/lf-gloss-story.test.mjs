import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Effect, Equal } from "/vendor/effect-ui.js";
import { Gloss, ToggleCard } from "../../packages/default/widgets/lf-gloss.js";

/** @param {(s: any, card: HTMLElement) => void} steps */
const story = (steps) =>
  Effect.gen(function* () {
    const host = Equal.byReferenceUnsafe(document.createElement("lf-gloss"));
    const card = Equal.byReferenceUnsafe(document.createElement("span"));
    steps(yield* Story.make(Gloss, { host, card, phrase: "walking skeleton" }), card);
  }).pipe(Effect.scoped, Effect.runSync);

test("a press carries whether the card was open when the pointer went down", () =>
  story((s, card) => {
    s.send({ _tag: "CardChanged", open: true });
    s.send({ _tag: "Pressed", startedOpen: false });
    s.expectExact(ToggleCard);
    assert.equal(s.pending[0].command.args.card, card);
    assert.equal(s.pending[0].command.args.startedOpen, false);
    s.resolve(ToggleCard, { _tag: "CardChanged", open: true });
    s.send({ _tag: "CardChanged", open: false });
    s.send({ _tag: "Pressed", startedOpen: true });
    s.expectExact(ToggleCard);
    assert.equal(s.pending[0].command.args.card, card);
    assert.equal(s.pending[0].command.args.startedOpen, true);
    s.resolve(ToggleCard, { _tag: "CardChanged", open: false });
    assert.equal(s.model.open, false);
    s.expectNone();
  }));

test("the Model follows native popover changes without requesting a toggle", () =>
  story((s) => {
    s.send({ _tag: "CardChanged", open: true });
    assert.equal(s.model.open, true);
    s.expectNone();
    s.send({ _tag: "CardChanged", open: false });
    assert.equal(s.model.open, false);
    s.expectNone();
  }));

test("replacing or removing a gloss popover updates ariaControlsElements and lfPreview together", async () => {
  const host = /** @type {HTMLElement & {lfPreview?: () => unknown}} */ (
    document.createElement("lf-gloss")
  );
  const first = document.createElement("span");
  first.setAttribute("popover", "");
  first.textContent = "Original definition";
  host.append("walking skeleton", first);
  document.body.append(host);
  const reread = () => {
    // Descendant connect triggers defineWidget's inputs reread on the live root.
    const probe = document.createElement("span");
    host.append(probe);
    probe.dispatchEvent(
      new CustomEvent("lf-connect", { bubbles: true, composed: true }),
    );
    probe.remove();
  };
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  try {
    await flush();
    const mark = /** @type {HTMLButtonElement & {ariaControlsElements?: Element[]}} */ (
      host.querySelector("button.lf-gloss-mark")
    );
    assert.ok(mark);
    assert.deepEqual(mark.ariaControlsElements, [first]);
    assert.deepEqual(host.lfPreview?.(), {
      name: "walking skeleton",
      detail: ["Original definition"],
    });

    // Replace the popover child while lf-gloss stays mounted.
    const second = document.createElement("span");
    second.setAttribute("popover", "");
    second.textContent = "Updated definition";
    first.replaceWith(second);
    reread();
    await flush();
    const afterSwap =
      /** @type {HTMLButtonElement & {ariaControlsElements?: Element[]}} */ (
        host.querySelector("button.lf-gloss-mark")
      );
    assert.ok(afterSwap);
    assert.deepEqual(afterSwap.ariaControlsElements, [second]);
    assert.deepEqual(host.lfPreview?.(), {
      name: "walking skeleton",
      detail: ["Updated definition"],
    });

    // Remove the popover child: button disappears and lfPreview withdraws.
    second.remove();
    reread();
    await flush();
    assert.equal(host.querySelector("button.lf-gloss-mark"), null);
    assert.equal(host.lfPreview, undefined);
  } finally {
    host.remove();
  }
});
