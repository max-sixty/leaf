/** The DOM-write sensor judges native mutation batches rather than API calls. */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "../harness/fixtures.ts";
import { REPO_ROOT } from "../harness/session.ts";
import { consumeBrowserErrors } from "../harness/watches.ts";

const WATCH_PLATFORM_SOURCE = fs.readFileSync(
  path.join(REPO_ROOT, "tests", "watch_platform.js"),
  "utf8",
);
const WRITE_WATCH_SOURCE = fs.readFileSync(
  path.join(REPO_ROOT, "tests", "write_watch.js"),
  "utf8",
);

interface WeakRootWindow extends Window {
  retainedRoot?: ShadowRoot;
  discardedRoot?: WeakRef<ShadowRoot>;
}

const RESTATEMENT_DOC = `data:text/html,${encodeURIComponent(
  '<div hidden id="changed-shadow"><span></span></div>' +
    '<div hidden id="retained-shadow"><span></span></div>' +
    '<div hidden id="changed-text"><span>before</span></div>' +
    '<div hidden id="changed-attribute"><span title="before"></span></div>' +
    '<div hidden id="changed-descendants"><span><i>before</i></span></div>' +
    '<div hidden id="membership"><i data-for="old"></i></div>' +
    '<div hidden id="order"><i data-for="a"></i><i data-for="b"></i></div>' +
    '<div hidden id="measurement"><i></i></div>' +
    '<div hidden id="frame"><iframe></iframe></div>' +
    '<div hidden id="frame-parent"><span><iframe></iframe></span></div>' +
    '<div hidden id="frame-shadow"><span></span></div>' +
    '<div hidden id="frame-mixed"><span>same</span><iframe></iframe></div>' +
    '<div hidden id="frame-and-restatement"><span>same</span><iframe></iframe></div>' +
    '<div hidden id="frame-between-restatement"><span>same</span><iframe></iframe></div>' +
    '<div hidden id="retained-content"><span title="before">before</span></div>' +
    '<div hidden id="nested-roundtrip"><span><i>before</i></span></div>' +
    '<div hidden id="before-restore"><span>before</span></div>' +
    '<div hidden id="after-restore"><span>before</span></div>' +
    '<div hidden id="retained"><i></i><b></b></div>' +
    '<div hidden id="cloned"><i></i><b></b></div>' +
    '<div hidden id="replaced"><i></i><b></b></div>' +
    '<div hidden id="mixed"><i></i></div>' +
    '<div hidden id="split-mixed"><i></i><b></b></div>' +
    '<div hidden id="cloned-run"><i></i><b></b></div>' +
    '<div hidden id="markers"><!----><i></i><!----></div>' +
    '<div hidden id="mixed-markers"><!----><i></i><!----></div>' +
    '<div hidden id="marker-order"><!----><i></i><!----></div>' +
    '<div hidden id="textual">Text</div>',
)}`;

function applyGenuineChanges(): void {
  for (const id of ["changed-shadow", "retained-shadow"]) {
    const container = document.getElementById(id)!;
    const host = container.firstChild as HTMLElement;
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = "<b>before</b>";
    if (id === "changed-shadow") {
      root.host.remove();
      (root.firstChild!.firstChild as Text).data = "after";
      container.append(root.host);
    }
  }
  const text = document.getElementById("changed-text")!;
  const words = text.firstChild as HTMLElement;
  words.remove();
  words.textContent = "after";
  text.append(words);

  const attributes = document.getElementById("changed-attribute")!;
  const labelled = attributes.firstChild as HTMLElement;
  labelled.remove();
  labelled.title = "after";
  labelled.setAttributeNS("urn:test", "p:state", "after");
  labelled.setAttributeNS("urn:another", "q:state", "before");
  (document.getElementById("retained-content")!.firstChild as Element).setAttributeNS(
    "urn:test",
    "p:state",
    "before",
  );
  attributes.append(labelled);

  const descendants = document.getElementById("changed-descendants")!;
  const changed = descendants.firstChild as HTMLElement;
  changed.remove();
  (changed.firstChild!.firstChild as Text).data = "after";
  descendants.append(changed);

  const membership = document.getElementById("membership")!;
  const arrival = document.createElement("i");
  arrival.dataset["for"] = "new";
  (membership.firstChild as Element).remove();
  membership.append(arrival);

  const order = document.getElementById("order")!;
  order.append(order.firstChild!);

  const measurement = document.getElementById("measurement")!;
  const probe = document.createElement("i");
  measurement.append(probe);
  probe.remove();

  // Detachment resets a frame's browsing context even when its node returns.
  const frame = document.getElementById("frame")!;
  const iframe = frame.firstChild as HTMLElement;
  iframe.remove();
  frame.append(iframe);

  const frameParent = document.getElementById("frame-parent")!;
  const enclosing = frameParent.firstChild as HTMLElement;
  enclosing.remove();
  frameParent.append(enclosing);

  const frameShadow = document.getElementById("frame-shadow")!;
  const frameHost = frameShadow.firstChild as HTMLElement;
  frameHost.attachShadow({ mode: "closed" }).innerHTML = "<iframe></iframe>";
  frameHost.remove();
  frameShadow.append(frameHost);

  const frameMixed = document.getElementById("frame-mixed")!;
  frameMixed.replaceChildren(...frameMixed.childNodes);

  const markers = document.getElementById("markers")!;
  (markers.firstChild as Comment).replaceWith(document.createComment(""));
  (markers.lastChild as Comment).remove();
  markers.append(document.createComment(""));
}

test("genuine child-list and frame changes emit no unchanged-write finding", async ({
  page,
}) => {
  // Run in its own document so teardown rejects any finding here; `write_watch.js`
  // deduplicates per document, so a second batch on the same page could mask one.
  await page.goto(RESTATEMENT_DOC);
  await page.evaluate(applyGenuineChanges);
});

test("child list restatements are judged across one delivery", async ({ page }) => {
  await page.goto(RESTATEMENT_DOC);
  await page.evaluate(applyGenuineChanges);

  await page.evaluate(() => {
    const namespaced = document.getElementById("changed-attribute")!
      .firstChild as Element;
    namespaced.setAttributeNS("urn:test", "p:state", "new");
    namespaced.setAttributeNS("urn:another", "q:state", "before");

    const shadow = document.getElementById("retained-shadow")!;
    const host = shadow.firstChild as HTMLElement;
    host.remove();
    shadow.append(host);

    const content = document.getElementById("retained-content")!;
    const repeated = content.firstChild as HTMLElement;
    repeated.remove();
    repeated.setAttributeNS("urn:test", "p:state", "before");
    repeated.title = "after";
    (repeated.firstChild as Text).data = "after";
    repeated.title = "before";
    (repeated.firstChild as Text).data = "before";
    content.append(repeated);

    const nested = document.getElementById("nested-roundtrip")!;
    const parent = nested.firstChild as HTMLElement;
    parent.remove();
    const inner = parent.firstChild as HTMLElement;
    inner.remove();
    parent.append(inner);
    nested.append(parent);

    const before = document.getElementById("before-restore")!;
    (before.firstChild!.firstChild as Text).data = "after";
    const beforeChild = before.firstChild as HTMLElement;
    beforeChild.remove();
    before.append(beforeChild);

    const after = document.getElementById("after-restore")!;
    const afterChild = after.firstChild as HTMLElement;
    afterChild.remove();
    after.append(afterChild);
    (afterChild.firstChild as Text).data = "after";

    const retained = document.getElementById("retained")!;
    const same = retained.firstChild as HTMLElement;
    same.remove();
    retained.prepend(same);

    const cloned = document.getElementById("cloned")!;
    const twin = cloned.firstChild!.cloneNode(true);
    (cloned.firstChild as Element).remove();
    cloned.prepend(twin);

    const replaced = document.getElementById("replaced")!;
    (replaced.firstChild as Element).replaceWith(replaced.firstChild!.cloneNode(true));

    const mixed = document.getElementById("mixed")!;
    (mixed.firstChild as Element).replaceWith(mixed.firstChild!.cloneNode(true));
    mixed.append(document.createElement("b"));

    const split = document.getElementById("split-mixed")!;
    const first = split.firstChild as HTMLElement;
    first.remove();
    split.prepend(first);
    split.append(document.createElement("span"));

    const run = document.getElementById("cloned-run")!;
    const twins = [...run.children].map((node) => node.cloneNode(true));
    while (run.firstChild) run.firstChild.remove();
    for (const t of twins) run.append(t);

    const mixedMarkers = document.getElementById("mixed-markers")!;
    const markedTwins = [...mixedMarkers.childNodes].map((node) =>
      node.cloneNode(true),
    );
    while (mixedMarkers.firstChild) mixedMarkers.firstChild.remove();
    for (const t of markedTwins) mixedMarkers.append(t);

    const markerOrder = document.getElementById("marker-order")!;
    const renderedNode = markerOrder.children[0]!;
    renderedNode.remove();
    markerOrder.prepend(renderedNode);

    const textual = document.getElementById("textual")!;
    const words = textual.firstChild!.cloneNode(true);
    (textual.firstChild as Text).remove();
    textual.append(words);

    const frameAndRestatement = document.getElementById("frame-and-restatement")!;
    const sameSpan = frameAndRestatement.firstChild as HTMLElement;
    sameSpan.remove();
    frameAndRestatement.prepend(sameSpan);
    frameAndRestatement.append(frameAndRestatement.lastChild!);

    const frameBetweenRestatement = document.getElementById(
      "frame-between-restatement",
    )!;
    const interleavedSpan = frameBetweenRestatement.firstChild as HTMLElement;
    const interleavedFrame = frameBetweenRestatement.lastChild as HTMLElement;
    interleavedSpan.remove();
    interleavedFrame.remove();
    frameBetweenRestatement.append(interleavedFrame);
    frameBetweenRestatement.prepend(interleavedSpan);
  });

  const failures = await consumeBrowserErrors(page, { code: "unchanged-write" });
  const actual = failures
    .map((failure) =>
      JSON.stringify([
        failure.values["what"],
        ...(failure.values["node"] as readonly string[]),
      ]),
    )
    .sort();
  const expected = [
    ["children", "div#retained-shadow"],
    ["children", "div#retained-content"],
    ["title", "span", "div#retained-content"],
    ["state", "span", "div#retained-content"],
    ["state", "span", "div#changed-attribute"],
    ["text", "#text", "span", "div#retained-content"],
    ["children", "div#nested-roundtrip"],
    ["children", "span", "div#nested-roundtrip"],
    ["children", "div#before-restore"],
    ["children", "div#after-restore"],
    ["children", "div#retained"],
    ["children", "div#cloned"],
    ["children", "div#replaced"],
    ["children", "div#mixed"],
    ["children", "div#split-mixed"],
    ["children", "div#cloned-run"],
    ["children", "div#mixed-markers"],
    ["children", "div#marker-order"],
    ["children", "div#textual"],
    ["children", "div#frame-and-restatement"],
    ["children", "div#frame-between-restatement"],
  ]
    .map((entry) => JSON.stringify(entry))
    .sort();
  expect(actual).toEqual(expected);
});

// A playground draws each option of a setting on the page and puts the page back
// (packages/playground/widgets/pictures.ts).
test("only the script that hangs a playground's pictures may put a value back", async ({
  page,
}) => {
  await page.goto(
    `data:text/html,${encodeURIComponent(
      ["pictured", "restated", "alone"]
        .map((id) => `<p id="${id}" title="before">before</p>`)
        .join("") + '<div class="lf-playground-picture"></div>',
    )}`,
  );
  await page.evaluate(async () => {
    const [pictured, restated, alone] = document.querySelectorAll("p");
    const roundTrip = (node: Element) => {
      for (const words of ["after", "before"]) {
        node.textContent = words;
        node.setAttribute("title", words);
      }
    };
    roundTrip(pictured!);
    restated!.textContent = "before";
    restated!.title = "before";
    document.querySelector(".lf-playground-picture")!.append("A picture");
    await new Promise((resolve) => setTimeout(resolve));
    roundTrip(alone!);
  });
  const failures = await consumeBrowserErrors(page, { code: "unchanged-write" });
  expect(failures.map(({ values }) => [values["what"], values["node"]]).sort()).toEqual(
    [
      ["children", ["p#alone"]],
      ["children", ["p#restated"]],
      ["title", ["p#alone"]],
      ["title", ["p#restated"]],
    ],
  );
});

test("shadow observation does not retain discarded components", async ({
  browserName,
  watchedBrowser,
}) => {
  test.skip(browserName !== "chromium", "reads Chromium's DevTools protocol");
  const context = await watchedBrowser.unwatched.newContext();
  try {
    const page = await context.newPage();
    await page.addInitScript(`${WATCH_PLATFORM_SOURCE}\n${WRITE_WATCH_SOURCE}`);
    const findings: Record<string, unknown>[] = [];
    await page.exposeBinding(
      "__leafWatchFinding",
      (_source, found: Record<string, unknown>) => {
        findings.push(found);
      },
    );
    await page.goto("data:text/html,<body></body>");
    await page.evaluate(() => {
      const host = document.createElement("div");
      host.hidden = true;
      document.body.append(host);
      const root = host.attachShadow({ mode: "closed" });
      root.innerHTML = "<span>Kept</span>";
      host.remove();
      const win = window as WeakRootWindow;
      win.retainedRoot = root;
      win.discardedRoot = new WeakRef(root);
    });
    const session = await context.newCDPSession(page);
    try {
      await session.send("HeapProfiler.collectGarbage");
      // A detached root the page still owns remains watched, including closed roots.
      await page.evaluate(() => {
        const win = window as WeakRootWindow;
        win.retainedRoot!.firstChild!.textContent = "Kept";
      });
      expect(findings.map((finding) => finding["code"])).toEqual(["unchanged-write"]);
      await page.evaluate(() => {
        delete (window as WeakRootWindow).retainedRoot;
      });
      await session.send("HeapProfiler.collectGarbage");
      expect(
        await page.evaluate(
          () => (window as WeakRootWindow).discardedRoot?.deref() === undefined,
        ),
      ).toBe(true);
    } finally {
      await session.detach();
    }
  } finally {
    await context.close();
  }
});

test("a scroll write that moves nothing is the page's finding", async ({ page }) => {
  const html =
    '<div id="box" style="height:100px;overflow:auto">' +
    '<div style="height:400px"></div></div>' +
    "<script>" +
    "const box = document.getElementById('box');" +
    "function restate() { box.scrollTop = box.scrollTop; }" +
    "function move() { box.scrollTo({top: 50}); }" +
    "function glide() { box.scrollTo({top: box.scrollTop, behavior: 'smooth'}); }" +
    "</script>";
  await page.goto(`data:text/html,${encodeURIComponent(html)}`);
  await page.evaluate(() => {
    const win = window as unknown as {
      box: HTMLElement;
      move(): void;
      glide(): void;
      restate(): void;
    };
    win.move();
    win.glide();
    win.box.scrollTop = win.box.scrollTop;
    win.restate();
  });
  const failures = await consumeBrowserErrors(page, { code: "unmoved-scroll" });
  expect(failures).toHaveLength(1);
  const failure = failures[0]!;
  expect(failure.values["node"]).toEqual(["div#box"]);
  expect(failure.values["how"]).toBe("scrollTop");
  expect((failure.values["by"] as readonly string[])[0]?.startsWith("restate")).toBe(
    true,
  );
});
