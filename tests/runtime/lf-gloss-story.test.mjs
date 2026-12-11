import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { mountTree } from "./mount-tree.mjs";
import { afterDraw } from "/runtime/readings/effect-root.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { Gloss, ToggleCard } from "../../packages/default/widgets/lf-gloss.js";

const parse = (html) => {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  return walkSource(tpl.content);
};

/** @param {(s: any) => void} steps */
const story = (steps) =>
  Effect.gen(function* () {
    steps(
      yield* Story.make(Gloss, {
        children: [
          "walking skeleton",
          {
            tag: "span",
            key: "card",
            attrs: { popover: "" },
            children: ["A thin slice."],
          },
        ],
      }),
    );
  }).pipe(Effect.scoped, Effect.runSync);

test("a press carries whether the card was open when the pointer went down", () =>
  story((s) => {
    s.send({ _tag: "CardChanged", open: true });
    s.send({ _tag: "Pressed", startedOpen: false });
    s.expectExact(ToggleCard);
    assert.equal(s.pending[0].command.args.startedOpen, false);
    s.resolve(ToggleCard, { _tag: "CardChanged", open: true });
    s.send({ _tag: "CardChanged", open: false });
    s.send({ _tag: "Pressed", startedOpen: true });
    s.expectExact(ToggleCard);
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
  adoptRegistry({
    "lf-gloss": {},
    $modules: { "lf-gloss": true },
  });
  const container = document.createElement("div");
  document.body.append(container);
  const tree = mountTree(
    container,
    parse(
      '<lf-gloss id="g1">walking skeleton<span id="p1" popover>Original definition</span></lf-gloss>',
    ),
  );
  const flush = async () => {
    await afterDraw(() => {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    await afterDraw(() => {});
  };
  const host = () =>
    /** @type {HTMLElement & {lfPreview?: () => unknown}} */ (
      container.querySelector("lf-gloss")
    );
  try {
    await flush();
    const mark = /** @type {HTMLButtonElement & {ariaControlsElements?: Element[]}} */ (
      host().querySelector("button.lf-gloss-mark")
    );
    const first = host().querySelector("[popover]");
    assert.ok(mark);
    assert.ok(first);
    assert.deepEqual(mark.ariaControlsElements, [first]);
    assert.deepEqual(host().lfPreview?.(), {
      name: "walking skeleton",
      detail: ["Original definition"],
    });

    // Replace the popover child via a Source revision while lf-gloss stays mounted.
    tree.revise(
      parse(
        '<lf-gloss id="g1">walking skeleton<span id="p2" popover>Updated definition</span></lf-gloss>',
      ),
    );
    await flush();
    const afterSwap =
      /** @type {HTMLButtonElement & {ariaControlsElements?: Element[]}} */ (
        host().querySelector("button.lf-gloss-mark")
      );
    const second = host().querySelector("[popover]");
    assert.ok(afterSwap);
    assert.ok(second);
    assert.deepEqual(afterSwap.ariaControlsElements, [second]);
    assert.deepEqual(host().lfPreview?.(), {
      name: "walking skeleton",
      detail: ["Updated definition"],
    });

    // Remove the popover child: button disappears and lfPreview withdraws.
    tree.revise(parse('<lf-gloss id="g1">walking skeleton</lf-gloss>'));
    await flush();
    assert.equal(host().querySelector("button.lf-gloss-mark"), null);
    assert.equal(host().lfPreview, undefined);
  } finally {
    tree.close();
    container.remove();
  }
});
