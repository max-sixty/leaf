import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Scene } from "effect/ui/testing";
import { HtmlScene } from "effect/ui/html/testing";
import { Effect } from "/vendor/effect-ui.js";
import { ThreadMark } from "/runtime/leaf.js";
import { AdvertisesKeys, ScopeBindings } from "/runtime/dom/keyboard/shown-keys.js";
import { Group, WatchHeading } from "../../packages/default/widgets/lf-group.js";

const controlsLocator = Locator.className("lf-group-controls");
const heading = { tag: "h2", key: "h2", attrs: {}, children: ["Ship?"] };
const hgroupHeading = {
  tag: "hgroup",
  key: "hg",
  attrs: {},
  children: [{ tag: "p", key: "kicker", attrs: {}, children: ["Decision"] }, heading],
};

test("lf-group seats its Thread button on live heading-led groups", () =>
  Effect.gen(function* () {
    const start = (extra = {}) =>
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(Group, {
          id: "ship-q",
          children: ["\n  ", heading],
          ...extra,
        });
        scene.shared(ScopeBindings, {});
        scene.shared(AdvertisesKeys, true);
        return scene;
      });
    const marks = (scene) => Scene.children(scene.view, ThreadMark);

    // A live heading-led group holds its Thread button alone in `.lf-group-controls`.
    const live = yield* start();
    live.expectMount(WatchHeading({ tag: "h2" }));
    assert.equal(live.all(controlsLocator).length, 1);
    assert.deepEqual(
      marks(live).map(({ props }) => props),
      [{ class: "lf-group-comment" }],
    );

    // Also drawn when opened by an `<hgroup>` containing a visible heading.
    const hgroupScene = yield* start({ children: ["\n  ", hgroupHeading] });
    hgroupScene.expectMount(WatchHeading({ tag: "h2" }));
    assert.equal(marks(hgroupScene).length, 1);

    // Omitted without page id, inside an exhibit, or in a thread message.
    for (const extra of [{ id: "" }, { readonly: true }, { surface: "message" }])
      assert.equal((yield* start(extra)).all(controlsLocator).length, 0, extra);

    // Omitted when the group does not open with a visible heading, leaving the top-right
    // corner to its first child (nested `lf-group`, `<pre>`, prose, or hidden heading).
    for (const children of [
      [],
      [{ tag: "pre", key: "pre", attrs: {}, children: [] }],
      [{ tag: "lf-group", key: "inner", attrs: { id: "inner" }, children: [heading] }],
      ["Lead words ", heading],
      [{ ...heading, attrs: { hidden: "" } }],
      [
        {
          ...hgroupHeading,
          children: [{ ...heading, attrs: { hidden: "" } }],
        },
      ],
      [{ tag: "p", key: "hidden-p", attrs: { hidden: "" }, children: [] }, heading],
      [
        {
          tag: "hgroup",
          key: "hg-empty",
          attrs: {},
          children: [{ tag: "p", key: "p", attrs: {}, children: ["Kicker"] }],
        },
      ],
    ]) {
      const scene = yield* start({ children });
      assert.equal(scene.all(controlsLocator).length, 0);
    }
  }).pipe(Effect.scoped, Effect.runSync));
