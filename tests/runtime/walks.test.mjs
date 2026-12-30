/* How `Walks` (records/walks.js) steps a walk: a repeat of its key goes on from the stop
   being arrived at, one arrival runs at a time, any other input ends the chain, and what
   the user let go of is where the next press starts. The stops here are plain elements
   and the arrivals settle as each test says. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { Atom, Context, Effect, Exit, Layer, Scope } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { blurToReading } from "/runtime/readings/focus-return.js";
import { currentLocationLayer, focusDestination } from "/runtime/dom/focus.js";
import { pressLayer } from "/runtime/dom/press.js";
import { createChangeWalk } from "/runtime/panel/change-walk.js";
import { onward, restingWalk, retireWalk } from "/runtime/records/walk-position.js";
import {
  pagePlace,
  positionOf,
  stepping,
  Walks,
  walkOrigin,
} from "/runtime/records/walks.js";
import { getService, provideDocumentLayer } from "/runtime/base/document-context.js";
import { noticeReadingAtom, Notifications } from "/runtime/transport/notifications.js";
import { byUser } from "./user-event.mjs";

// jsdom lays nothing out, so no point of the window shows a block to read.
document.elementsFromPoint = () => [];

/** @param {string} key @param {any} [more] */
const press = (key, more = {}) =>
  document.body.dispatchEvent(
    byUser(new KeyboardEvent("keydown", { bubbles: true, key, ...more })),
  );
const pressPage = () =>
  document.body.dispatchEvent(
    byUser(new PointerEvent("pointerdown", { bubbles: true })),
  );

/** Paragraphs to walk, one for each of `names`, and the service, which says into `said`.
 *  @param {any} t @param {string[]} names @param {any} [more] */
async function walking(t, names, more = {}) {
  document.body.innerHTML = `<main>${names
    .map((name) => `<p id="${name}" tabindex="0">${name}</p>`)
    .join("")}</main>`;
  drawAt(document.body, 100);
  /** @type {string[]} */
  const said = [];
  const scope = Scope.makeUnsafe();
  const context = await Effect.runPromise(
    Layer.buildWithScope(
      Walks.layer.pipe(
        Layer.provide(
          Layer.succeed(
            Notifications,
            /** @type {any} */ ({ announce: (words) => said.push(words) }),
          ),
        ),
        Layer.provide(documentRuntime.layer),
      ),
      scope,
    ),
  );
  t.after(async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void));
    pressPage();
    retireWalk();
    document.body.replaceChildren();
  });
  const stopOf = (/** @type {string} */ name) => ({
    key: name,
    place: document.getElementById(name),
    mark: { mark: "plain", unread: false, working: false },
    name: () => `The ${name}`,
  });
  const stops = Atom.make(names.map(stopOf)).pipe(Atom.keepAlive);
  /** @type {{ key: string, ends: (arrived: boolean) => void, stopped: boolean }[]} */
  const arrivals = [];
  const landed = /** @type {string[]} */ ([]);
  /** @type {(string | null)[][]} */
  const left = [];
  const walk = {
    id: "thread",
    keys: ["t", "Shift+t"],
    press: null,
    stops,
    names: () => ({ noun: "Stop", qualifier: "" }),
    on: (get, at) =>
      (at?.kind === "current-location" &&
        get(stops).find(({ place }) => place && place === at.place)?.key) ||
      null,
    arrive: ({ key, place }) =>
      Effect.gen(function* () {
        const end = /** @type {PromiseWithResolvers<boolean>} */ (
          Promise.withResolvers()
        );
        const arrival = {
          key,
          stopped: false,
          ends: end.resolve,
        };
        arrivals.push(arrival);
        const arrived = yield* Effect.promise(() => end.promise).pipe(
          Effect.onInterrupt(() => Effect.sync(() => (arrival.stopped = true))),
        );
        if (arrived && place) focusDestination(place, "move");
        return arrived;
      }),
    landed: ({ key }, stops) => {
      landed.push(key);
      left.push(stops);
    },
    ...more,
  };
  return {
    walks: Context.get(context, Walks),
    walk: /** @type {any} */ (walk),
    keep: (kept) => documentRuntime.registry.set(stops, kept.map(stopOf)),
    arrivals,
    landed,
    left,
    said,
    stand: (name) => focusDestination(document.getElementById(name), "move"),
  };
}
/** A surface of Leaf's chrome holding the user, who stands on no place of the page there.
 *  @param {string} [thread] the thread it draws */
function inSurface(thread) {
  const view = document.createElement("div");
  if (thread) {
    view.dataset.lfThreadView = "";
    view.dataset.lfThread = thread;
  }
  view.tabIndex = -1;
  view.classList.add("lf-chrome");
  document.querySelector("main")?.after(view);
  focusDestination(view, "move");
  return view;
}
/** Draws `node` in the window, `top` from its head. */
const drawAt = (/** @type {any} */ node, /** @type {number} */ top) => {
  const box = new DOMRect(0, top, 100, 20);
  node.getBoundingClientRect = () => box;
  node.getClientRects = () => [box];
};
const headings = (arrivals) => arrivals.map(({ key }) => key);

test("a repeat goes on from the stop being arrived at, and the newest arrival alone lands", async (t) => {
  const { walks, walk, arrivals, landed, said, stand } = await walking(t, [
    "a",
    "b",
    "c",
  ]);
  stand("a");
  press("t");
  const first = walks.step(walk, 1);
  assert.equal(stepping(), true);
  press("Shift", { shiftKey: true });
  press("t");
  const second = walks.step(walk, 1);
  assert.deepEqual(headings(arrivals), ["b", "c"]);
  assert.equal(await first, false);
  assert.equal(arrivals[0].stopped, true);
  assert.equal(stepping(), true);
  arrivals[1].ends(true);
  assert.equal(await second, true);
  assert.equal(stepping(), false);
  assert.deepEqual(landed, ["c"]);
  // What it says names the stop, for a user who can't see the pips.
  assert.deepEqual(said, ["Stop 3 of 3, The c"]);
  // From the last stop the walk comes round.
  press("t");
  walks.step(walk, 1);
  assert.equal(headings(arrivals).at(-1), "a");
});

test("another input ends the arrival, and the next press starts from the user", async (t) => {
  const { walks, walk, arrivals, landed, stand } = await walking(t, ["a", "b", "c"]);
  stand("a");
  const first = walks.step(walk, 1);
  press("x");
  assert.equal(await first, false);
  assert.equal(arrivals[0].stopped, true);
  assert.equal(stepping(), false);
  walks.step(walk, 1);
  pressPage();
  walks.step(walk, 1);
  assert.deepEqual(headings(arrivals), ["b", "b", "b"]);
  assert.deepEqual(landed, []);
});

test("a control's walk goes on from its stop at each press of the control", async (t) => {
  const { walks, walk, arrivals, stand } = await walking(t, ["a", "b", "c"], {
    keys: [],
  });
  stand("a");
  const pressControl = () => {
    pressPage();
    walks.step(walk, 1);
  };
  pressControl();
  pressControl();
  pressControl();
  assert.deepEqual(headings(arrivals), ["b", "c", "a"]);
});

test("another walk, or the loss of the stop being arrived at, starts from the user", async (t) => {
  const { walks, walk, arrivals, keep, stand } = await walking(t, ["a", "b", "c"]);
  stand("a");
  const first = walks.step(walk, 1);
  const other = { ...walk, id: "question", keys: ["q"] };
  walks.step(other, -1);
  assert.equal(await first, false);
  assert.deepEqual(headings(arrivals), ["b", "c"]);
  keep(["a", "b"]);
  walks.step(other, 1);
  assert.equal(headings(arrivals).at(-1), "b");
});

test("a stop named outright is gone to while another is being arrived at", async (t) => {
  const { walks, walk, arrivals, stand } = await walking(t, ["a", "b", "c"]);
  stand("a");
  const first = walks.step(walk, 1);
  const rested = walks.rest(walk);
  t.after(rested);
  const named = restingWalk(readAtom)?.jump?.(0);
  assert.equal(await first, false);
  arrivals[1].ends(true);
  assert.equal(await named, true);
  assert.equal(await walks.step(walk, 1, { stop: "gone" }), false);
  walks.step(walk, 1, { stop: "b" });
  assert.deepEqual(headings(arrivals), ["b", "a", "c"]);
});

test("an arrival that fails lands nowhere and leaves the walk ready", async (t) => {
  const { walks, walk, landed, said, stand } = await walking(t, ["a", "b"]);
  stand("a");
  const refused = { ...walk, arrive: () => Effect.succeed(false) };
  assert.equal(await walks.step(refused, 1), false);
  const logged = t.mock.method(console, "error", () => {});
  const broken = {
    ...walk,
    arrive: () => Effect.promise(() => Promise.reject(new Error("no way there"))),
  };
  assert.equal(await walks.step(broken, 1), false);
  logged.mock.restore();
  assert.equal(stepping(), false);
  assert.deepEqual([landed, said], [[], []]);
});

test("a thread with no place on the page is where the next press starts until the user acts", async (t) => {
  const { walks, walk, arrivals, stand } = await walking(t, ["a", "b"]);
  const view = inSurface("g2");
  const parkedAt = () => {
    const { kind, thread } = walkOrigin();
    return kind === "at" ? thread : null;
  };
  blurToReading();
  assert.equal(parkedAt(), "g2");
  // An arrival that doesn't land leaves the user there.
  const missed = walks.step({ ...walk, near: ({ thread }) => thread && "b" }, 1);
  assert.equal(arrivals[0].key, "b");
  arrivals[0].ends(false);
  await missed;
  assert.equal(parkedAt(), "g2");
  // So does a surface of Leaf's they pass through on the way.
  inSurface();
  blurToReading();
  assert.equal(parkedAt(), "g2");
  // Losing sight of what they were reading, a press on the page, or arriving anywhere on
  // it, ends it.
  drawAt(document.body, -500);
  assert.equal(parkedAt(), null);
  drawAt(document.body, 100);
  focusDestination(view, "move");
  blurToReading();
  pressPage();
  assert.equal(parkedAt(), null);
  focusDestination(view, "move");
  blurToReading();
  stand("a");
  blurToReading();
  assert.notEqual(parkedAt(), "g2");
});

test("a walk is joined only at the stop the user is on, and rests in the field when asked", async (t) => {
  const { walks, walk, landed, stand } = await walking(t, ["a", "b"], {
    stands: () => true,
  });
  stand("b");
  assert.equal(walks.join(walk, "a"), false);
  assert.equal(walks.join(walk, "b"), true);
  assert.deepEqual(landed, ["b"]);
  assert.equal(positionOf(walk, readAtom)?.position, 2);
  const stop = walks.rest(walk);
  assert.equal(restingWalk(readAtom)?.text, "Stop 2 of 2");
  stop();
  assert.equal(restingWalk(readAtom), null);
});

test("a place let go of is where the next press starts while the window shows it", async (t) => {
  const { stand } = await walking(t, ["a", "b"]);
  const a = document.getElementById("a");
  drawAt(a, 100);
  stand("a");
  blurToReading();
  const parked = () => (walkOrigin().kind === "at" ? walkOrigin().place : null);
  assert.equal(parked(), a);
  inSurface();
  blurToReading();
  assert.equal(parked(), a);
  drawAt(a, -500);
  assert.equal(parked(), null);
});

test("a surface closing while a step is under way leaves the walk going on", async (t) => {
  const { walks, walk, arrivals, landed, stand } = await walking(t, ["a", "b", "c"]);
  stand("a");
  walks.step(walk, 1);
  // The card the user stood in, then a surface of Leaf's that shows no thread.
  inSurface("g2");
  blurToReading();
  inSurface();
  blurToReading();
  const second = walks.step(walk, 1);
  assert.deepEqual(headings(arrivals), ["b", "c"]);
  arrivals[1].ends(false);
  assert.equal(await second, false);
  // Landing nowhere leaves the user where they let go.
  assert.equal(walkOrigin().thread, "g2");
  const third = walks.step({ ...walk, near: () => "c" }, 1);
  arrivals[2].ends(true);
  assert.equal(await third, true);
  assert.deepEqual(landed, ["c"]);
  blurToReading();
  assert.notEqual(walkOrigin().thread, "g2");
});

test("a landing hears every stop its steps left, by a key or a pip", async (t) => {
  const { walks, walk, arrivals, left, stand } = await walking(t, ["a", "b", "c"]);
  const lands = async (/** @type {Promise<boolean> | undefined} */ arriving) => {
    arrivals.at(-1)?.ends(true);
    assert.equal(await arriving, true);
    return left.at(-1);
  };
  stand("a");
  walks.step(walk, 1);
  assert.deepEqual(await lands(walks.step(walk, 1)), ["a", "b"]);
  stand("a");
  walks.step(walk, 1);
  assert.deepEqual(await lands(walks.step(walk, -1)), ["a", "b"]);
  t.after(walks.rest(walk));
  stand("a");
  assert.deepEqual(await lands(restingWalk(readAtom)?.jump?.(2)), ["a"]);
  // Steps given up are no part of a later landing.
  stand("a");
  walks.step(walk, 1);
  press("Escape");
  stand("b");
  assert.deepEqual(await lands(walks.step(walk, 1)), ["b"]);
});

/** Steps `walk` onto its stop after `from`, with the user arrived there. */
async function walkedOnto({ walks, walk, arrivals, stand }, from) {
  stand(from);
  const step = walks.step(walk, 1);
  arrivals.at(-1).ends(true);
  assert.equal(await step, true);
}

test("an act that takes the user's stop out of the walk goes on to the next, and leaves its own notice standing", async (t) => {
  const walked = await walking(t, ["a", "b", "c"]);
  const { arrivals, keep, said } = walked;
  await walkedOnto(walked, "a");
  const goesOn = onward(readAtom);
  keep(["a", "c"]);
  getService(Notifications).notice("Put b away");
  const going = goesOn()?.go();
  assert.equal(arrivals.at(-1)?.key, "c");
  // The strip marks the stop being arrived at, since the one the user was on is gone.
  assert.equal(positionOf(walked.walk, readAtom)?.position, 2);
  arrivals.at(-1)?.ends(true);
  assert.equal(await going, true);
  assert.equal(said.at(-1), "Stop 2 of 2, The c");
  assert.equal(readAtom(noticeReadingAtom).message, "Put b away");
  // Past the last stop it comes round.
  const round = onward(readAtom);
  keep(["a"]);
  round()?.go();
  assert.equal(arrivals.at(-1)?.key, "a");
});

test("an act pressed in the user's stop goes on from there though the press takes no focus", async (t) => {
  const walked = await walking(t, ["a", "b", "c"], {
    on: (get, at) => at?.place?.closest("p")?.id ?? null,
  });
  t.after(
    provideDocumentLayer(document, Layer.mergeAll(pressLayer, currentLocationLayer)),
  );
  await walkedOnto(walked, "a");
  const resolve = document.createElement("button");
  document.getElementById("b")?.append(resolve);
  /** @type {ReturnType<ReturnType<typeof onward>>} */
  let next = null;
  resolve.addEventListener("click", () => {
    const goesOn = onward(readAtom);
    walked.keep(["a", "c"]);
    next = goesOn();
  });
  const input = { bubbles: true, composed: true, isPrimary: true, button: 0 };
  resolve.dispatchEvent(byUser(new PointerEvent("pointerdown", input)));
  resolve.dispatchEvent(byUser(new MouseEvent("mousedown", input)));
  // Safari focuses no button, so focus leaves the stop for nowhere.
  /** @type {HTMLElement} */ (document.activeElement).blur();
  await new Promise((heard) => setTimeout(heard));
  resolve.dispatchEvent(byUser(new PointerEvent("pointerup", input)));
  resolve.dispatchEvent(byUser(new MouseEvent("click", input)));
  assert.equal(document.activeElement, document.body);
  next?.go();
  assert.equal(walked.arrivals.at(-1)?.key, "c");
});

test("an act goes nowhere from off the walk, from a stop it left as it was, or from the last", async (t) => {
  const walked = await walking(t, ["a", "b"]);
  const { keep, stand } = walked;
  stand("a");
  const unwalked = onward(readAtom);
  keep(["b"]);
  assert.equal(unwalked(), null);
  keep(["a", "b"]);
  await walkedOnto(walked, "a");
  assert.equal(onward(readAtom)(), null);
  const last = onward(readAtom);
  keep([]);
  assert.equal(last(), null);
});

test("a newer input than the act keeps the walk from going on", async (t) => {
  const walked = await walking(t, ["a", "b", "c"]);
  await walkedOnto(walked, "a");
  const goesOn = onward(readAtom);
  walked.keep(["a", "c"]);
  const next = goesOn();
  press("x");
  assert.equal(await next?.go(), false);
  assert.deepEqual(headings(walked.arrivals), ["b"]);
});

test("a step from the only stop goes back to it", async (t) => {
  const { walks, walk, arrivals, landed, stand } = await walking(t, ["a"]);
  stand("a");
  const again = walks.step(walk, 1);
  arrivals[0].ends(true);
  assert.equal(await again, true);
  assert.deepEqual(landed, ["a"]);
});

test("a stop that left the walk as the user reached it is said by name alone", async (t) => {
  const { walks, walk, arrivals, keep, said, stand } = await walking(t, [
    "a",
    "b",
    "c",
  ]);
  stand("a");
  const step = walks.step(walk, 1);
  keep(["a", "c"]);
  arrivals[0].ends(true);
  await step;
  assert.deepEqual(said, ["The b"]);
});

test("a change a new version has replaced is not arrived at", async (t) => {
  await walking(t, ["a"]);
  const at = document.getElementById("a");
  const changes = createChangeWalk(async (resolve) => Boolean(resolve()));
  const arrive = (/** @type {any} */ change) =>
    Effect.runPromise(changes.arrive(/** @type {any} */ ({ change })));
  assert.equal(await arrive({ at, blocks: [at], gap: null }), true);
  const gone = document.createElement("p");
  assert.equal(await arrive({ at: gone, blocks: [gone], gap: null }), false);
});

test("a question walk parks via seats and let-go without stands, survives ArrowDown/Escape, clears on page click, and retires when empty", async (t) => {
  const { walks, walk, arrivals, keep } = await walking(t, ["q1", "q2"], {
    id: "question",
    keys: ["q", "Shift+q"],
    names: () => ({ noun: "Question", qualifier: "" }),
  });
  const q1 = document.getElementById("q1");
  const q2 = document.getElementById("q2");
  drawAt(q1, 100);
  drawAt(q2, 200);
  // Mirror QUESTION_WALK (panel/question-walk.ts): `seats` keeps answered questions
  // while `stops` holds only unanswered ones, with no `stands` override.
  const allSeats = readAtom(walk.stops);
  const questionWalk = {
    ...walk,
    seats: Atom.make(allSeats).pipe(Atom.keepAlive),
    on: (get, at) =>
      (at?.kind === "current-location" &&
        get(questionWalk.seats).find(({ place }) => place && place === at.place)
          ?.key) ||
      null,
  };

  // Step onto q1 (position 1 of 2), then answer it (q1 drops from stops, stays in seats).
  const first = walks.step(questionWalk, 1);
  arrivals[0].ends(true);
  await first;
  assert.equal(positionOf(questionWalk, readAtom)?.position, 1);

  keep(["q2"]);
  const parkedOnSeat = positionOf(questionWalk, readAtom);
  assert.equal(parkedOnSeat?.position, 0);
  assert.equal(parkedOnSeat?.total, 1);
  assert.equal(parkedOnSeat?.target, null);

  // Non-click keys (ArrowDown) leave the parked walk intact.
  press("ArrowDown");
  assert.equal(positionOf(questionWalk, readAtom)?.position, 0);
  assert.equal(positionOf(questionWalk, readAtom)?.total, 1);

  // Escape blurs to reading (`onLetGo` parks `q1` in `parked`), keeping "1 question" standing.
  press("Escape");
  blurToReading();
  assert.equal(positionOf(questionWalk, readAtom)?.position, 0);
  assert.equal(positionOf(questionWalk, readAtom)?.total, 1);

  // Clicking outside on the page clears `parked` and drops the walk pips.
  pressPage();
  assert.equal(positionOf(questionWalk, readAtom), null);

  // Stepping onto the remaining question and answering it retires the walk completely.
  const last = walks.step(questionWalk, 1);
  arrivals[1].ends(true);
  await last;
  assert.equal(positionOf(questionWalk, readAtom)?.position, 1);
  assert.equal(positionOf(questionWalk, readAtom)?.total, 1);
  keep([]);
  assert.equal(positionOf(questionWalk, readAtom), null);
});

test("closing a thread question parks the walk on it and the next step returns to that question", async (t) => {
  const walked = await walking(t, ["q1", "q2"], {
    names: () => ({ noun: "Question", qualifier: "" }),
    stands: () => true,
    near: ({ thread }) => (thread === "t2" ? "q2" : null),
  });
  const { walks, walk, arrivals, said } = walked;
  const stop = walks.rest(walk);
  t.after(stop);

  // Step onto Q1, then Q2, standing inside thread `t2`'s surface.
  let step = walks.step(walk, 1);
  arrivals.at(-1).ends(true);
  await step;
  step = walks.step(walk, 1);
  arrivals.at(-1).ends(true);
  await step;
  assert.equal(positionOf(walk, readAtom)?.position, 2);
  inSurface("t2");

  // Escape closes the thread surface (`blurToReading`), leaving the walk parked on `t2` with count resting.
  press("Escape");
  blurToReading();
  assert.equal(walkOrigin().kind, "at");
  assert.equal(walkOrigin().thread, "t2");
  assert.equal(restingWalk(readAtom)?.text, "2 questions");

  // Next `q` resumes directly onto Question 2 of 2 (not back to Question 1).
  const resume = walks.step(walk, 1);
  assert.equal(arrivals.at(-1).key, "q2");
  arrivals.at(-1).ends(true);
  await resume;
  assert.equal(positionOf(walk, readAtom)?.position, 2);
  assert.equal(restingWalk(readAtom)?.text, "Question 2 of 2");
  assert.match(said.at(-1), /^Question 2 of 2/);
});

test("the thread walk goes on from a seated thread the panel holds", async (t) => {
  const walked = await walking(t, ["seated", "after"]);
  const { walks, walk, arrivals } = walked;
  const seated = document.getElementById("seated");
  drawAt(seated, 100);
  // Focus moves into the panel (holding no page thread of its own) while the panel
  // keeps the seated thread in `pagePlace`: the walk continues from `seated` to `after`.
  inSurface();
  pagePlace.set({
    held: { focus: new WeakRef(seated), place: new WeakRef(seated), thread: null },
    stands: () => true,
  });
  t.after(() => pagePlace.set(null));
  const step = walks.step(walk, 1);
  assert.equal(arrivals.at(-1).key, "after");
  arrivals.at(-1).ends(true);
  assert.equal(await step, true);
});

test("empty thread and question walks announce No open threads and No questions", async () => {
  const { TestGlobalEvents, HtmlPlay } = await import("effect/ui/html/testing");
  const { TestHost } = await import("effect/ui/testing");
  const { Html, Schema } = await import("/vendor/effect-ui.js");
  const { contents } = await import("/runtime/lib/effect-helpers.js");
  const { Keys } = await import("/runtime/dom/keyboard/keyboard.js");
  const { PageFinder, PickerKeys, pickerLayer } =
    await import("/runtime/annotations/composing/page-search.js");
  const { SelectMode } = await import("/runtime/annotations/composing/select-mode.js");
  const { documentContextFor } = await import("/runtime/base/document-context.js");
  const { QuestionKeys, ReadingKeys, walkKeysLayer } =
    await import("/runtime/panel/page-walk-keys.js");
  const { AnchorTravel, PageNavigation } =
    await import("/runtime/records/app-services.js");
  const { ThreadWalk } = await import("/runtime/panel/thread-walk.js");
  const { Versions } = await import("/runtime/features/version.js");
  const { applicationState } = await import("/runtime/state/semantic-state.js");
  const { servedState } = await import("../served.mjs");

  applicationState.identify(1);
  applicationState.adopt(servedState({ taken: 500 }));
  const notices = [];
  const announcements = [];
  const emptyStops = Atom.make([]).pipe(Atom.keepAlive);
  const emptyWalk = {
    id: "empty",
    keys: [],
    press: null,
    stops: emptyStops,
    names: () => ({ noun: "Stop", qualifier: "" }),
    on: () => null,
    arrive: () => Effect.succeed(false),
    landed: () => {},
  };
  const Root = Html.component({
    name: "EmptyWalkKeys",
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      contents(h, [
        ReadingKeys(h, { key: "reading" }),
        QuestionKeys(h, { key: "questions" }),
        PickerKeys(h, { key: "picker" }),
        Keys(h, { key: "keys" }),
      ]),
  });
  const notificationsLayer = Layer.succeed(Notifications, {
    notice: (msg) => notices.push(msg),
    announce: (msg) => announcements.push(msg),
    answerStep: () => {},
    gesture: () => {},
  });
  const sharedLayers = Layer.mergeAll(
    notificationsLayer,
    Layer.succeed(ThreadWalk, emptyWalk),
    Layer.succeed(PageNavigation, { questions: emptyWalk }),
    Layer.succeed(AnchorTravel, { arrive: () => Promise.resolve(false) }),
    Layer.succeed(Versions, { endComparison: () => {} }),
    documentRuntime.layer,
  );
  const env = Layer.mergeAll(
    walkKeysLayer.pipe(Layer.provide(Walks.layer)),
    pickerLayer.pipe(
      Layer.provide(PageFinder.layer.pipe(Layer.provideMerge(SelectMode.layer))),
    ),
  ).pipe(
    Layer.provideMerge(sharedLayers),
    Layer.provideMerge(TestHost.layer()),
    Layer.provideMerge(TestGlobalEvents.layer),
  );
  await Effect.gen(function* () {
    yield* HtmlPlay.make(Root, {});
    yield* TestHost.settle;
    // Fresh and held-repeat presses on real ReadingKeys (`t`/`Shift+t`), QuestionKeys
    // (`q`), and PickerKeys walk (`n`) all repeat (`repeat: true`), while non-walk `s`
    // (`select.mode.open`) ignores `repeat: true`.
    for (const payload of [
      { key: "t", shift: false, repeat: false },
      { key: "t", shift: false, repeat: true },
      { key: "T", shift: true, repeat: false },
      { key: "T", shift: true, repeat: true },
      { key: "q", shift: false, repeat: false },
      { key: "q", shift: false, repeat: true },
      { key: "n", shift: false, repeat: true },
      { key: "n", shift: false, repeat: false },
      { key: "s", shift: false, repeat: true },
    ]) {
      yield* TestGlobalEvents.fire("document", "keydown", payload);
      yield* TestHost.settle;
    }
  }).pipe(
    Effect.scoped,
    Effect.provide(env),
    Effect.provideContext(documentContextFor(document)),
    Effect.runPromise,
  );
  assert.deepEqual(notices, [
    "No open threads",
    "No open threads",
    "No open threads",
    "No open threads",
    "No questions",
    "No questions",
    "No search to repeat",
    "No search to repeat",
  ]);
  assert.deepEqual(announcements, []);
});
