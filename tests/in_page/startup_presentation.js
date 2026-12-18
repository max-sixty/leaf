/* Compiled from startup_presentation.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/startup/test_presentation.py reads inside the page: where a
   surface stands among the page's layers, and the page's reading regions
   (readings/reading-regions.ts). */
import {
  effectiveScroller,
  preserveReadingRegions,
  ReadingRegion,
  readingRegion,
  readingRegionFor,
  readingRegions,
  regionScrollBehavior,
  shownRegionBounds,
  stackLevel,
  watchReadingRegionTransitions,
} from "/runtime/check-api.js";
import { shadowStage } from "/runtime/widget-api.js";
import { Effect, Mount } from "/vendor/effect-ui.js";

/** Whether `surface` stands over the floating panel, by the layer it draws in
 *  (dom/geometry.ts, `stackLevel`) and by what a press at the panel's centre lands on. */
export function standsOverPanel(surface         )          {
  const panel = document.querySelector(".lf-floating-panel");
  if (!panel) throw new Error("the page has no floating panel");
  const box = panel.getBoundingClientRect();
  return (
    stackLevel(surface) > stackLevel(panel) &&
    surface.contains(
      document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2),
    )
  );
}

/** Each reading region the page holds: its id, the ids of its host and its body, and
 *  the subject it shows. */
export function regions()




    {
  return readingRegions().map(({ id, host, body, subject }) => ({
    id,
    host: host?.id ?? null,
    body: body.id,
    subject: subject ?? null,
  }));
}

/** The id of the body of the region `id`, or null while the page holds no such
 *  region. */
export function regionBody(id        )                {
  return readingRegion(id)?.body.id ?? null;
}

// Run `read`, which reads the page by changing it and putting it back, unwatched: the
// write watch would read the change as a write that changes nothing
// (tests/write_watch.js, `lfUnwatched`).
const unwatched =    (read         )    => {
  const run          = Reflect.get(window, "lfUnwatched");
  if (typeof run !== "function") throw new Error("the page has no write watch");
  const value          = run(read);
  // `lfUnwatched` hands back what `read` returned.
  return value     ;
};

/** Whether the page holds the region `id`. */
export function holdsRegion(id        )          {
  return readingRegion(id) !== undefined;
}

// A box a package holds as a region, as `asReadingRegion` marks and mounts it.
const hold = (box         , name        , bound         ) => {
  box.setAttribute("data-lf-scroll", name);
  const args                                   = { name };
  if (bound !== undefined) args.bound = bound;
  Effect.runFork(
    Mount.run(ReadingRegion, { node: box, args, send: () => Effect.void }).pipe(
      Effect.scoped,
    ),
  );
};
const frames = () =>
  new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));

/** Walk the regions of the pane `outer` and the pane it holds through the changes a
 *  package makes to them, and say what each change left: which box scrolls each region
 *  and how, the shifts announced between scrollers, the bounds of a hidden region, the
 *  ids a twin box, a staged box and a message's box take, and the phases of two
 *  compositions where the second supersedes the first. */
export async function regionTransitions(outer         ) {
  const main = document.querySelector("main");
  const outerBody = outer.querySelector("#outer-body");
  const previewHost = outer.querySelector             ("#preview-host");
  const previewBody = outer.querySelector("#preview-body");
  const heading = outer.querySelector("#pane-heading");
  const header = outer.querySelector("header");
  if (!main || !outerBody || !previewHost || !previewBody || !heading || !header)
    throw new Error("the page lacks the panes this walk reads");

  const scrollerName = (scroller         ) =>
    scroller === document.scrollingElement ? "document" : scroller.id;
  const shifts               = [];
  let shifted = () => {};
  const unwatch = watchReadingRegionTransitions((event) => {
    if (event.phase !== "shift") return;
    // A shift of the window's band names no region.
    shifts.push(
      event.shifted
        .map((moved) =>
          moved.region
            ? [moved.region.id, scrollerName(moved.from), scrollerName(moved.to)]
            : ["band"],
        )
        .sort(),
    );
    shifted();
  });
  const nextShift = () =>
    new Promise      ((done) => {
      shifted = done;
    });
  const idOf = (box         ) => readingRegionFor(box)?.id;
  const outerId = idOf(outerBody);
  const previewId = idOf(previewBody);
  if (!outerId || !previewId) throw new Error("a pane's body holds no region");
  const flow = {
    outer: scrollerName(effectiveScroller(outerId)),
    preview: scrollerName(effectiveScroller(previewId)),
    scroll_behavior: regionScrollBehavior(previewId),
  };

  // Each change waits out the frame its shift was announced in, so the next resize is
  // not one the observer's own delivery is still settling.
  let shift = nextShift();
  outer.classList.add("held");
  await shift;
  await frames();
  const held = {
    outer: scrollerName(effectiveScroller(outerId)),
    preview: scrollerName(effectiveScroller(previewId)),
    scroll_behavior: regionScrollBehavior(previewId),
    focusRegion: idOf(heading) ?? null,
  };

  shift = nextShift();
  outer.classList.add("preview-flows");
  await shift;
  await frames();
  const previewFlows = {
    preview: scrollerName(effectiveScroller(previewId)),
    scroll_behavior: regionScrollBehavior(previewId),
  };

  const hiddenBounds = unwatched(() => {
    previewHost.hidden = true;
    const bounds = shownRegionBounds(previewId);
    previewHost.hidden = false;
    return bounds;
  });

  const bodyRegion = (box         ) =>
    readingRegions().find(({ body }) => body === box)?.id;
  // A second box its host names alike is a region too, under an id of this document
  // alone: the first keeps the name.
  const twin = document.createElement("div");
  header.append(twin);
  hold(twin, "body");
  const twinId = bodyRegion(twin);
  const kept = readingRegion(outerId)?.body === outerBody;
  twin.remove();

  // A region is named after the nearest element with an id, one in a shadow tree
  // included, and a region in a message by this document alone, where a box that is
  // bounded too holds two regions.
  const staged = document.createElement("section");
  staged.id = "stage-host";
  const message = document.createElement("div");
  message.className = "lf-msg-body";
  message.innerHTML = '<section id="in-message" data-lf-bound></section>';
  main.append(staged, message);
  const messageBox = message.firstElementChild;
  if (!messageBox) throw new Error("the message holds no box");
  hold(messageBox, "list", "");
  // A widget's shadow tree is a stage Leaf hears, as `shadowStage` builds it.
  shadowStage(
    staged,
    ["first", "second"].map((id) => {
      const holder = document.createElement("div");
      holder.id = id;
      holder.innerHTML = "<div></div>";
      return holder;
    }),
  );
  const stagedIds = [...(staged.shadowRoot?.querySelectorAll("[id] > div") ?? [])].map(
    (box) => (hold(box, "list"), bodyRegion(box)),
  );
  const messageId = bodyRegion(messageBox);
  await frames();
  const messageRegions = readingRegions().filter(
    ({ body }) => body === messageBox,
  ).length;
  staged.remove();
  message.remove();

  // A second composition change supersedes an unfinished first: both announce their
  // start, and only the newer one reports where it ended.
  const phases                      = [];
  const unwatchPhases = watchReadingRegionTransitions((event) => {
    if (event.phase !== "shift")
      phases.push([event.phase, "retained" in event && event.retained]);
  });
  let release = () => {};
  const first = preserveReadingRegions(
    outer,
    () =>
      new Promise      ((done) => {
        release = done;
      }),
  );
  const second = preserveReadingRegions(outer, async () => {});
  await second;
  release();
  await first;

  unwatchPhases();
  unwatch();
  return {
    outerId,
    previewId,
    flow,
    held,
    previewFlows,
    shifts,
    hiddenBounds,
    kept,
    twinId,
    stagedIds,
    messageId,
    messageRegions,
    phases,
  };
}

/** Take the pane `pane` out of the document and put it back, the user's words in its
 *  field, and say whether its region retired while it was gone, which body the region
 *  holds once it is back, the field's words, the pane's label, and whether its first
 *  child is still the author's own. */
export function paneMoved(pane         ) {
  const main = document.querySelector("main");
  const input = pane.querySelector("input");
  if (!main || !input) throw new Error("the page lacks the pane's field");
  const id = `lf-region:${pane.id}:body`;
  const authored = pane.firstChild;
  input.value = "User draft";
  return unwatched(() => {
    pane.remove();
    const retired = readingRegion(id) === undefined;
    main.append(pane);
    return {
      retired,
      restored: readingRegion(id)?.body.id ?? null,
      value: input.value,
      label: pane.getAttribute("aria-label"),
      unwrapped: authored === pane.firstChild,
    };
  });
}
