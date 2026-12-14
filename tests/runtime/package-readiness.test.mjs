/* Reading a package's own document does not depend on the private event log. */
import assert from "node:assert/strict";
import test from "node:test";
import { applicationState } from "../../browser/runtime/state/semantic-state.js";
import { hearKey } from "../../browser/runtime/dom/keyboard/key-events.js";
import { revealView } from "../../browser/runtime/base/view-reveals.js";
import { reveal } from "../../browser/runtime/dom/widget-elements.js";
import { adoptRegistry } from "../../browser/runtime/state/registry.js";
import "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { mountTree } from "./mount-tree.mjs";
import { hostKeyboard } from "./keyboard-host.mjs";
import "../../packages/default/widgets/lf-tabs.js";

adoptRegistry({
  $layer: { generation: "package-readiness" },
  $modules: { "lf-tabs": "widgets/lf-tabs.js" },
  "lf-tabs": {
    views: { members: "lf-tab" },
  },
  "lf-tab": {},
});

// The set draws what a key or a focus says in Effect UI's flush, a microtask after it.
const drawn = () => new Promise((resolve) => setTimeout(resolve));

for (const phase of ["waiting", "offline"])
  test(`package tabs remain keyboard-operable while saved state is ${phase}`, async (t) => {
    await hostKeyboard(t);
    applicationState.setPhase(phase);
    const owner = document.createElement("section");
    document.body.append(owner);
    const template = document.createElement("template");
    template.innerHTML =
      '<lf-tabs id="reading-views"><lf-tab id="first" label="First">One</lf-tab><lf-tab id="second" label="Second">Two</lf-tab></lf-tabs>';
    const tree = mountTree(owner, walkSource(template.content));
    try {
      await drawn();
      const tabs = [...owner.querySelectorAll('[role="tab"]')];
      assert.equal(tabs.length, 2);
      tabs[0].focus();
      // The keys step from the tab focus is on, which it says as it arrives.
      await drawn();
      const press = new window.KeyboardEvent("keydown", {
        key: "ArrowRight",
        cancelable: true,
      });
      assert.equal(hearKey(press), true);
      assert.equal(press.defaultPrevented, true);
      await drawn();
      assert.equal(tabs[1].getAttribute("aria-selected"), "true");
      // The step lands the user on the tab it opened.
      assert.equal(document.activeElement, tabs[1]);
    } finally {
      tree.close();
      owner.remove();
      applicationState.setPhase("ready");
    }
  });

test("viewsOf leaves generated holders untouched on reads, commits on show, isolates superseded exits, and emits accepted reveals", async () => {
  const { Effect, Exit, Scope, Stream } = await import("/vendor/effect-ui.js");
  const { viewsOf } = await import("/runtime/effect-widget.js");
  adoptRegistry({
    "lf-package-views": {
      views: { members: ".view" },
    },
  });
  const holders = ["opening", "keeping"].map((id) => {
    const holder = document.createElement("lf-package-views");
    holder.id = `package-${id}`;
    // A package-generated holder can contain real views, beside generated apparatus.
    holder.setAttribute("data-lf-gen", "");
    holder.innerHTML = `
      <article id="${id}-first" class="view">First</article>
      <article id="${id}-second" class="view">Second</article>
      <article id="${id}-third" class="view">Third</article>
      <article class="view" data-lf-gen>Apparatus</article>
      <p data-lf-view hidden>Former member</p>
      <section><article class="view">Nested view</article></section>`;
    document.body.append(holder);
    return holder;
  });
  try {
    const [opening, keeping] = holders;
    const [first, second, third, apparatus, former] = opening.children;
    const openingViews = viewsOf(opening);
    const before = opening.outerHTML;
    // Nothing in the address or the tab names a member.
    assert.equal(openingViews.opening(), null);
    assert.deepEqual(openingViews.members, [first, second, third]);
    assert.equal(opening.outerHTML, before);
    openingViews.show(first);
    assert.equal(opening.hasAttribute("data-lf-views"), false);
    assert.equal(first.hasAttribute("hidden"), false);
    assert.equal(second.getAttribute("hidden"), "");
    assert.equal(apparatus.hasAttribute("data-lf-view"), false);
    assert.equal(former.hasAttribute("data-lf-view"), false);
    assert.equal(former.hasAttribute("hidden"), false);

    assert.equal(openingViews.opening(), first);
    // A member that leaves membership hands the opening to the one that followed it.
    first.classList.remove("view");
    assert.equal(openingViews.opening(), second);
    openingViews.show(second);
    assert.equal(first.hasAttribute("data-lf-view"), false);

    const [cardA, cardB, cardC] = keeping.children;
    const keepingViews = viewsOf(keeping);
    /** @type {Element[]} */
    const revealed = [];
    const scope = Scope.makeUnsafe();
    Effect.runFork(
      Stream.runForEach(keepingViews.reveals, (member) =>
        Effect.sync(() => {
          revealed.push(member);
        }),
      ).pipe(Scope.provide(scope)),
    );
    try {
      // Show A, then transition A -> B keeping A visible as leaving.
      keepingViews.show(cardA);
      const finishAB = keepingViews.show(cardB, cardA);
      assert.equal(cardA.hasAttribute("hidden"), false);
      assert.equal(cardB.hasAttribute("hidden"), false);
      assert.equal(cardC.getAttribute("hidden"), "");

      // Authoritative reveal of C during A -> B exit commits C, emits C on `reveals`,
      // and supersedes `finishAB` so calling it later does not reselect B.
      await drawn();
      revealView(keeping, cardC);
      await drawn();
      assert.equal(cardC.hasAttribute("hidden"), false);
      assert.equal(cardA.getAttribute("hidden"), "");
      assert.equal(cardB.getAttribute("hidden"), "");
      assert.deepEqual(revealed, [cardC]);

      finishAB();
      assert.equal(cardC.hasAttribute("hidden"), false);
      assert.equal(cardB.getAttribute("hidden"), "");
      assert.equal(keepingViews.opening(), cardC);

      // Show null hides all members while the tab keeps the member last shown.
      const finishToRecap = keepingViews.show(null, cardC);
      assert.equal(cardC.hasAttribute("hidden"), false);
      finishToRecap();
      finishToRecap(); // idempotent
      assert.equal(cardC.getAttribute("hidden"), "");
      assert.equal(keepingViews.opening(), cardC);
      // Two reveals in the same task discard the superseded one before consumers see it.
      revealed.length = 0;
      revealView(keeping, cardA);
      revealView(keeping, cardC);
      await drawn();
      assert.deepEqual(revealed, [cardC]);

      // Removing `member` mid-exit opens the member that followed it instead of hiding
      // every one.
      keepingViews.show(cardA);
      const finishRemoved = keepingViews.show(cardB, cardA);
      cardB.remove();
      finishRemoved();
      assert.equal(cardC.hasAttribute("hidden"), false);
      assert.equal(cardA.getAttribute("hidden"), "");
      assert.equal(keepingViews.opening(), cardC);

      // Leaf's travel opens a hidden member in a shadow root through the same owner.
      const shadowHost = document.createElement("div");
      const shadow = shadowHost.attachShadow({ mode: "open" });
      const shadowViewsEl = document.createElement("lf-package-views");
      shadowViewsEl.id = "shadow-holder";
      shadowViewsEl.innerHTML =
        '<article id="sa" class="view">A</article><article id="sb" class="view">B</article>';
      shadow.append(shadowViewsEl);
      document.body.append(shadowHost);
      const [sa, sb] = shadowViewsEl.children;
      const sv = viewsOf(shadowViewsEl);
      /** @type {Element[]} */
      const shadowRevealed = [];
      const shadowScope = Scope.makeUnsafe();
      Effect.runFork(
        Stream.runForEach(sv.reveals, (member) =>
          Effect.sync(() => {
            shadowRevealed.push(member);
          }),
        ).pipe(Scope.provide(shadowScope)),
      );
      try {
        sv.show(sa);
        await drawn();
        reveal(sb, () => true);
        await drawn();
        assert.equal(sb.hasAttribute("hidden"), false);
        assert.equal(sa.getAttribute("hidden"), "");
        assert.deepEqual(shadowRevealed, [sb]);
      } finally {
        await Effect.runPromise(Scope.close(shadowScope, Exit.void));
        shadowHost.remove();
      }
    } finally {
      await Effect.runPromise(Scope.close(scope, Exit.void));
    }
  } finally {
    for (const holder of holders) holder.remove();
  }
});
