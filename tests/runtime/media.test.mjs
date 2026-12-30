/* An anchored comment box's media projection removes only the suffix its writer appended, and an
   image link pressed before the document's root draws Leaf's chrome keeps its own
   destination. */
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

import { Effect, Exit, Scope } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { mountRoot } from "/runtime/readings/effect-root.js";
import { documentContextFor } from "/runtime/base/document-context.js";
import {
  MediaKeys,
  isZoomableImage,
  readAttachedMedia,
  viewerOpening,
  writeAttachedMedia,
} from "/runtime/records/media.js";

const opened = () => documentRuntime.registry.get(viewerOpening);

/** Hear presses on images as the chrome does while it draws `MediaKeys`, once its
 *  subscription has started, until the returned call. */
async function hearPresses() {
  const scope = Scope.makeUnsafe();
  const host = document.createElement("div");
  document.body.append(host);
  Effect.runSync(
    mountRoot(MediaKeys, {}, host, { key: "media-keys" }).pipe(
      Effect.provideContext(documentContextFor(document)),
      Scope.provide(scope),
    ),
  );
  await setImmediate();
  return () => {
    Effect.runSync(Scope.close(scope, Exit.void));
    host.remove();
  };
}

test("a stored draft preserves its exact text through the attached-media projection", () => {
  const images = ["/media/051bee487bfb5d13.png", "/media/aaaaaaaaaaaaaaaa.png"];
  for (const text of [
    "",
    "First line",
    "\nFirst line\n",
    "First line\n\n\n\n",
    "\n\n",
    "First\n\n\n\nLast",
  ])
    for (const paths of [[], images.slice(0, 1), images]) {
      const written = writeAttachedMedia(text, paths);
      const read = readAttachedMedia(written);
      assert.deepEqual(read, { text, paths }, JSON.stringify({ text, paths }));
      assert.equal(writeAttachedMedia(read.text, read.paths), written);
    }
  const inline =
    "An authored image ![Attached image](/media/051bee487bfb5d13.png) stays here.";
  assert.deepEqual(readAttachedMedia(inline), { text: inline, paths: [] });
});

test("an image link pressed before the viewer has a home keeps its own destination", () => {
  // The chrome, which draws the viewer, hears presses on images while it stands
  // (`MediaKeys`); a press before it stands follows the link rather than opening
  // nothing.
  const link = document.createElement("a");
  link.href = "/media/051bee487bfb5d13.png";
  const image = document.createElement("img");
  image.src = link.href;
  link.append(image);
  document.body.append(link);
  const press = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  /** @type {unknown[]} */
  const errors = [];
  const report = (/** @type {ErrorEvent} */ event) => errors.push(event.error);
  window.addEventListener("error", report);
  try {
    link.dispatchEvent(press);
  } finally {
    window.removeEventListener("error", report);
    link.remove();
  }
  assert.deepEqual(errors, []);
  assert.equal(press.defaultPrevented, false);
  assert.equal(opened(), null);
});

test("authored non-decorative images are zoomable regardless of path and interactive or decorative ones are not", async () => {
  const host = document.createElement("div");
  host.innerHTML = `
    <img id="standalone" src="/media/051bee487bfb5d13.png" alt="Chart screenshot">
    <img id="decorative" src="/media/051bee487bfb5d13.png" alt="">
    <img id="whitespace-alt" src="/media/051bee487bfb5d13.png" alt="   ">
    <img id="hidden-self" src="/media/051bee487bfb5d13.png" alt="Hidden" aria-hidden="true">
    <div aria-hidden="true"><img id="hidden-ancestor" src="/media/051bee487bfb5d13.png" alt="Hidden"></div>
    <img id="mapped" src="/media/051bee487bfb5d13.png" alt="Mapped" usemap="#m">
    <a href="/media/051bee487bfb5d13.png"><img id="in-link" src="/media/051bee487bfb5d13.png" alt="Linked"></a>
    <button type="button"><img id="in-button" src="/media/051bee487bfb5d13.png" alt="Button"></button>
    <div role="button"><img id="in-role-button" src="/media/051bee487bfb5d13.png" alt="Role button"></div>
    <details><summary><img id="in-summary" src="/media/051bee487bfb5d13.png" alt="Summary"></summary></details>
    <label><input type="checkbox"><img id="in-label" src="/media/051bee487bfb5d13.png" alt="Label"></label>
    <div data-lf-gen="1"><img id="in-gen" src="/media/051bee487bfb5d13.png" alt="Widget generated"></div>
    <lf-worktree id="wt"><div data-lf-gen="1"><div data-lf-authored="1"><img id="in-outlet" src="/media/051bee487bfb5d13.png" alt="Worktree capture"></div></div></lf-worktree>
    <div class="lf-ui"><img id="in-ui" src="/media/051bee487bfb5d13.png" alt="Chrome"></div>
    <img id="page-asset" src="/page/logo.png" alt="Page asset">
    <img id="external" src="https://example.com/media/051bee487bfb5d13.png" alt="External">
    <img id="data-url" src="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>" alt="Inline SVG">
  `;
  document.body.append(host);
  const stopHearing = await hearPresses();
  try {
    for (const id of ["standalone", "in-outlet", "page-asset", "external", "data-url"])
      assert.equal(isZoomableImage(host.querySelector(`#${id}`)), true, id);
    for (const id of [
      "decorative",
      "whitespace-alt",
      "hidden-self",
      "hidden-ancestor",
      "mapped",
      "in-link",
      "in-button",
      "in-role-button",
      "in-summary",
      "in-label",
      "in-gen",
      "in-ui",
    ])
      assert.equal(isZoomableImage(host.querySelector(`#${id}`)), false, id);

    // Clicking a zoomable image opens the viewer on it; clicking decorative does not.
    const decorativeClick = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    host.querySelector("#decorative").dispatchEvent(decorativeClick);
    assert.equal(decorativeClick.defaultPrevented, false);
    assert.equal(opened(), null);

    const standaloneClick = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    host.querySelector("#standalone").dispatchEvent(standaloneClick);
    assert.equal(standaloneClick.defaultPrevented, true);
    await setImmediate();
    assert.equal(opened()?.image.url, host.querySelector("#standalone").src);
    assert.equal(opened()?.image.alt, "Chart screenshot");
  } finally {
    documentRuntime.registry.set(viewerOpening, null);
    stopHearing();
    host.remove();
  }
});

test("figure captions split a leading bold title at a word boundary, keep plain captions muted, and preserve inline markup", async () => {
  const host = document.createElement("div");
  host.innerHTML = `
    <figure><img id="lead-period" src="/media/051bee487bfb5d13.png" alt="Diagram"><figcaption><strong>Panel and rail.</strong> On wide screens the panel floats.</figcaption></figure>
    <figure><img id="lead-inner-space" src="/media/051bee487bfb5d13.png" alt="Diagram"><figcaption><strong>Title </strong>trailing space inside bold</figcaption></figure>
    <figure><img id="lead-only" src="/media/051bee487bfb5d13.png" alt="Diagram"><figcaption><strong>Only strong</strong></figcaption></figure>
    <figure><img id="lead-midword" src="/media/051bee487bfb5d13.png" alt="Diagram"><figcaption><strong>Pre</strong>fix stays plain</figcaption></figure>
    <figure><img id="inline-code" src="/media/051bee487bfb5d13.png" alt="Diagram"><figcaption>1280×720 (what <code>page check --render</code> shows — fits)</figcaption></figure>
    <figure><img id="lead-and-code" src="/media/051bee487bfb5d13.png" alt="Diagram"><figcaption><strong>Check <code>--render</code>.</strong> Keeps <em>emphasis</em> too.</figcaption></figure>
    <figure><img id="plain" src="/media/051bee487bfb5d13.png" alt="Diagram"><figcaption>Plain single sentence.</figcaption></figure>
    <button id="explicit" class="lf-media-open" data-lf-media-url="/media/051bee487bfb5d13.png" data-lf-media-caption="before: the rail">Open</button>
  `;
  document.body.append(host);
  const stopHearing = await hearPresses();
  try {
    const click = async (id) => {
      host
        .querySelector(`#${id}`)
        .dispatchEvent(
          new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }),
        );
      await setImmediate();
      return { title: opened()?.image.title, detail: opened()?.image.detail };
    };
    assert.deepEqual(await click("lead-period"), {
      title: "Panel and rail.",
      detail: "On wide screens the panel floats.",
    });
    assert.deepEqual(await click("lead-inner-space"), {
      title: "Title",
      detail: "trailing space inside bold",
    });
    assert.deepEqual(await click("lead-only"), {
      title: "Only strong",
      detail: "",
    });
    assert.deepEqual(await click("lead-midword"), {
      title: "",
      detail: [{ tag: "strong", children: ["Pre"] }, "fix stays plain"],
    });
    assert.deepEqual(await click("inline-code"), {
      title: "",
      detail: [
        "1280×720 (what ",
        { tag: "code", children: ["page check --render"] },
        " shows — fits)",
      ],
    });
    assert.deepEqual(await click("lead-and-code"), {
      title: ["Check ", { tag: "code", children: ["--render"] }, "."],
      detail: ["Keeps ", { tag: "em", children: ["emphasis"] }, " too."],
    });
    assert.deepEqual(await click("plain"), {
      title: "",
      detail: "Plain single sentence.",
    });
    assert.deepEqual(await click("explicit"), {
      title: "",
      detail: "before: the rail",
    });
  } finally {
    documentRuntime.registry.set(viewerOpening, null);
    stopHearing();
    host.remove();
  }
});
