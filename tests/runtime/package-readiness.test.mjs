/* Reading a package's own document does not depend on the private event log. */
import assert from "node:assert/strict";
import test from "node:test";
import { applicationState } from "../../browser/runtime/state/semantic-state.js";
import { hearKey } from "../../browser/runtime/dom/keyboard/key-events.js";
import { Views } from "../../browser/runtime/base/views.js";
import { getService } from "../../browser/runtime/base/document-context.js";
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

test("viewsOf leaves generated holders untouched on reads, commits on show, keeps the member last shown, and emits accepted reveals", async () => {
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
    const opens = (views) => Effect.runSync(views.opening());
    const before = opening.outerHTML;
    // Nothing in the address or the tab names a member.
    assert.equal(opens(openingViews), null);
    assert.deepEqual(openingViews.members, [first, second, third]);
    assert.equal(opening.outerHTML, before);
    Effect.runSync(openingViews.show(first));
    assert.equal(opening.hasAttribute("data-lf-views"), false);
    assert.equal(first.hasAttribute("hidden"), false);
    assert.equal(second.getAttribute("hidden"), "");
    assert.equal(apparatus.hasAttribute("data-lf-view"), false);
    assert.equal(former.hasAttribute("data-lf-view"), false);
    assert.equal(former.hasAttribute("hidden"), false);

    assert.equal(opens(openingViews), first);
    // A member that leaves membership names nothing, though the tab saved it.
    first.classList.remove("view");
    assert.equal(opens(openingViews), null);
    Effect.runSync(openingViews.show(second, first));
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
      // A switch from A to B shows B and hides the rest.
      Effect.runSync(keepingViews.show(cardA));
      Effect.runSync(keepingViews.show(cardB, cardA));
      assert.equal(cardA.getAttribute("hidden"), "");
      assert.equal(cardB.hasAttribute("hidden"), false);
      assert.equal(cardC.getAttribute("hidden"), "");

      // A reveal of C shows C and emits it on `reveals`.
      await drawn();
      getService(Views).reveal(keeping, cardC);
      await drawn();
      assert.equal(cardC.hasAttribute("hidden"), false);
      assert.equal(cardA.getAttribute("hidden"), "");
      assert.equal(cardB.getAttribute("hidden"), "");
      assert.deepEqual(revealed, [cardC]);
      assert.equal(opens(keepingViews), cardC);

      // Show null hides all members while the tab keeps the member last shown.
      Effect.runSync(keepingViews.show(null, cardC));
      assert.equal(cardC.getAttribute("hidden"), "");
      assert.equal(opens(keepingViews), cardC);
      // Two reveals in the same task each reach the widget, the last one last, and the
      // holder shows the last.
      revealed.length = 0;
      getService(Views).reveal(keeping, cardA);
      getService(Views).reveal(keeping, cardC);
      await drawn();
      assert.deepEqual(revealed, [cardA, cardC]);
      assert.equal(cardC.hasAttribute("hidden"), false);
      assert.equal(cardA.getAttribute("hidden"), "");

      // A holder with an id whose members carry none: the store names no member, so a
      // reveal of a hidden one opens it and the widget hears it.
      const plain = document.createElement("lf-package-views");
      plain.id = "package-plain";
      plain.setAttribute("data-lf-gen", "");
      plain.innerHTML =
        '<article class="view">A</article><article class="view">B</article>';
      document.body.append(plain);
      const [plainA, plainB] = plain.children;
      const plainViews = viewsOf(plain);
      /** @type {Element[]} */
      const plainRevealed = [];
      const plainScope = Scope.makeUnsafe();
      Effect.runFork(
        Stream.runForEach(plainViews.reveals, (member) =>
          Effect.sync(() => {
            plainRevealed.push(member);
          }),
        ).pipe(Scope.provide(plainScope)),
      );
      try {
        Effect.runSync(plainViews.show(plainA));
        getService(Views).reveal(plain, plainB);
        await drawn();
        assert.equal(plainB.hasAttribute("hidden"), false);
        assert.equal(plainA.getAttribute("hidden"), "");
        assert.deepEqual(plainRevealed, [plainB]);
      } finally {
        await Effect.runPromise(Scope.close(plainScope, Exit.void));
        plain.remove();
      }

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
        Effect.runSync(sv.show(sa));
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
