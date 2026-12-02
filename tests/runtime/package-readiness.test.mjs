/* Reading a package's own document does not depend on the private event log. */
import assert from "node:assert/strict";
import test from "node:test";
import { applicationState } from "../../browser/runtime/state/semantic-state.js";
import { dispatchKey } from "../../browser/runtime/dom/keyboard/dispatch.js";
import { adoptRegistry } from "../../browser/runtime/state/registry.js";
import "../../packages/default/widgets/lf-tabs.js";

adoptRegistry({
  "lf-tabs": {
    views: { members: "lf-tab" },
  },
});

// The set draws what a key or a focus says in Effect UI's flush, a microtask after it.
const drawn = () => new Promise((resolve) => setTimeout(resolve));

for (const phase of ["waiting", "offline"])
  test(`package tabs remain keyboard-operable while saved state is ${phase}`, async () => {
    applicationState.setPhase(phase);
    const owner = document.createElement("section");
    owner.innerHTML =
      '<lf-tabs id="reading-views"><lf-tab id="first" label="First">One</lf-tab><lf-tab id="second" label="Second">Two</lf-tab></lf-tabs>';
    document.body.append(owner);
    const tabs = [...owner.querySelectorAll('[role="tab"]')];
    try {
      assert.equal(tabs.length, 2);
      tabs[0].focus();
      // The keys step from the tab focus is on, which it says as it arrives.
      await drawn();
      const press = new window.KeyboardEvent("keydown", {
        key: "ArrowRight",
        cancelable: true,
      });
      assert.equal(dispatchKey(press), true);
      assert.equal(press.defaultPrevented, true);
      await drawn();
      assert.equal(tabs[1].getAttribute("aria-selected"), "true");
      // The step lands the user on the tab it opened.
      assert.equal(document.activeElement, tabs[1]);
    } finally {
      owner.remove();
      applicationState.setPhase("ready");
    }
  });

test("viewsOf leaves generated holders untouched on reads, commits on show, isolates superseded exits, and emits accepted reveals", async () => {
  const { Effect, Exit, Scope, Stream } = await import("/vendor/effect-ui.js");
  const { viewsOf } = await import("/runtime/effect-widget.js");
  const { mounted, setMounted } = await import("/runtime/host/mounted.js");
  const { viewsHost } = await import("../../browser/runtime/records/views.js");
  const previousApp = mounted();
  setMounted({ ...(previousApp ?? {}), views: viewsHost });
  adoptRegistry({
    "lf-package-views": {
      views: { members: ".view", parts: true },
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
      <p data-lf-view hidden="until-found">Former member</p>
      <section><article class="view">Nested view</article></section>`;
    document.body.append(holder);
    return holder;
  });
  try {
    const [opening, keeping] = holders;
    const [first, second, third, apparatus, former] = opening.children;
    const openingViews = viewsOf(opening);
    const before = opening.outerHTML;
    assert.equal(openingViews.opening(), first);
    assert.equal(openingViews.opening(null), null);
    assert.deepEqual(openingViews.members, [first, second, third]);
    assert.equal(opening.outerHTML, before);
    openingViews.show(first);
    assert.equal(opening.getAttribute("data-lf-views"), "parts");
    assert.equal(apparatus.hasAttribute("data-lf-view"), false);
    assert.equal(former.hasAttribute("data-lf-view"), false);
    assert.equal(former.hasAttribute("hidden"), false);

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
      assert.equal(cardC.getAttribute("hidden"), "until-found");

      // Authoritative reveal of C during A -> B exit commits C, emits C on `reveals`,
      // and supersedes `finishAB` so calling it later does not reselect B.
      await drawn();
      window.lfViews.reveal(keeping, cardC);
      await drawn();
      assert.equal(cardC.hasAttribute("hidden"), false);
      assert.equal(cardA.getAttribute("hidden"), "until-found");
      assert.equal(cardB.getAttribute("hidden"), "until-found");
      assert.deepEqual(revealed, [cardC]);

      finishAB();
      assert.equal(cardC.hasAttribute("hidden"), false);
      assert.equal(cardB.getAttribute("hidden"), "until-found");
      assert.equal(keepingViews.opening(), cardC);

      // Show null hides all members while preserving the saved opening choice.
      const finishToRecap = keepingViews.show(null, cardC);
      assert.equal(cardC.hasAttribute("hidden"), false);
      finishToRecap();
      finishToRecap(); // idempotent
      assert.equal(cardC.getAttribute("hidden"), "until-found");
      assert.equal(keepingViews.opening(null), null);
      // Removing `member` mid-exit falls back to opening() instead of hiding every remaining member.
      keepingViews.show(cardA);
      const finishRemoved = keepingViews.show(cardB, cardA);
      cardB.remove();
      finishRemoved();
      assert.equal(cardA.hasAttribute("hidden"), false);
      assert.equal(cardC.getAttribute("hidden"), "until-found");
      assert.equal(keepingViews.opening(), cardA);

      // Shadow-root reveal forwards non-composed `beforematch` once to Leaf's reveal owner.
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
        sb.dispatchEvent(
          new window.Event("beforematch", { bubbles: true, composed: false }),
        );
        await drawn();
        assert.equal(sb.hasAttribute("hidden"), false);
        assert.equal(sa.getAttribute("hidden"), "until-found");
        assert.deepEqual(shadowRevealed, [sb]);
      } finally {
        await Effect.runPromise(Scope.close(shadowScope, Exit.void));
        shadowHost.remove();
      }
    } finally {
      await Effect.runPromise(Scope.close(scope, Exit.void));
    }

    // Startup bridge: before `setMounted` installs `views`, `viewsOf` still reads
    // prepaint's choice from `window.lfViews` and keeps reveal subscriptions across mount.
    setMounted(null);
    const startup = document.createElement("lf-package-views");
    startup.id = "startup-holder";
    startup.setAttribute("data-lf-view-members", ".view");
    startup.innerHTML =
      '<article id="st-a" class="view">A</article><article id="st-b" class="view">B</article>';
    document.body.append(startup);
    const [stA, stB] = startup.children;
    window.lfViews.keep(startup, stB, null);
    /** @type {Element[]} */
    const startupRevealed = [];
    const startupScope = Scope.makeUnsafe();
    try {
      const sv = viewsOf(startup);
      assert.equal(sv.opening(), stB);
      Effect.runFork(
        Stream.runForEach(sv.reveals, (member) =>
          Effect.sync(() => {
            startupRevealed.push(member);
          }),
        ).pipe(Scope.provide(startupScope)),
      );
      await drawn();
      setMounted({ ...(previousApp ?? {}), views: viewsHost });
      window.lfViews.reveal(startup, stA);
      await drawn();
      assert.deepEqual(startupRevealed, [stA]);
    } finally {
      await Effect.runPromise(Scope.close(startupScope, Exit.void));
      startup.remove();
    }

    // Off Leaf (neither mounted application nor `window.lfViews`): plain-page owner
    // handles zero-subscriber `beforematch`, detached selection cleanup, and former members.
    // Mount inside a shadow root so the non-composed `beforematch` does not hit the
    // test harness's already-installed `prepaint.js` document listener.
    setMounted(null);
    const savedLfViews = window.lfViews;
    // @ts-ignore testing plain page without prepaint
    delete window.lfViews;
    const plainHost = document.createElement("div");
    const plainRoot = plainHost.attachShadow({ mode: "open" });
    const plain = document.createElement("div");
    plain.setAttribute("data-lf-view-members", ".panel");
    plain.innerHTML =
      '<section id="p1" class="panel">1</section><section id="p2" class="panel">2</section><div data-lf-gen>bar</div>';
    plainRoot.append(plain);
    document.body.append(plainHost);
    try {
      const [p1, p2] = plain.children;
      const pv = viewsOf(plain);
      assert.deepEqual(pv.members, [p1, p2]);
      assert.equal(pv.opening(), p1);
      const finish = pv.show(p2, p1);
      assert.equal(p1.hasAttribute("hidden"), false);
      assert.equal(p2.hasAttribute("hidden"), false);
      finish();
      assert.equal(p1.getAttribute("hidden"), "until-found");
      assert.equal(p2.hasAttribute("hidden"), false);

      // Zero-subscriber `beforematch` switches plain-page selection and visibility.
      p1.dispatchEvent(
        new window.Event("beforematch", { bubbles: true, composed: false }),
      );
      assert.equal(p1.hasAttribute("hidden"), false);
      assert.equal(p2.getAttribute("hidden"), "until-found");
      assert.equal(pv.opening(), p1);

      // Removing a member's selector class clears its `data-lf-view` and `until-found` hide.
      p2.classList.remove("panel");
      pv.show(p1);
      assert.equal(p2.hasAttribute("data-lf-view"), false);
      assert.equal(p2.hasAttribute("hidden"), false);

      // Removing the selected member clears detached selection from `opening()`.
      p2.classList.add("panel");
      p1.remove();
      assert.equal(pv.opening(), p2);
    } finally {
      plainHost.remove();
      window.lfViews = savedLfViews;
    }
  } finally {
    for (const holder of holders) holder.remove();
    setMounted(previousApp);
  }
});
