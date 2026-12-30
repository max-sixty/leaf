/* The hint session's state machine (`createHintSession`): what a typed letter, Tab,
   Enter and Escape do to an armed map, and when the map is read again.

   Each case arms a session over a scene of links the test states, the way a caller
   (go-to-sequence.js, select-mode.js) does: `read` names the links in view that
   nothing covers, each with its code and its box, and `layout` puts a chip on each. The
   walk's rows stand in a scope of the case's own, which the keyboard the document's root
   hosts reads, and its press hands them back to the session, as each caller's does. A
   case awaits `arm`, which stands once the frames arming paints are drawn (hints.js), a
   paint is called where a frame would run one, and a scroll is the `scroll` and
   `scrollend` events the page's scroll tracking hears (dom/arrivals.js), with the page's
   clock held between them (`scrollStarts`), so no case waits on a clock. The live region
   speaks after its own delay (transport/notifications.js), which `TestClock` runs,
   once the keyboard has read what the case did. */

import assert from "node:assert/strict";
import test from "node:test";
import * as TestClock from "effect/testing/TestClock";
import { effectTest, provideDocumentTestLayer } from "./effect-test.mjs";

import {
  createHintSession,
  codedHints,
  hintChips,
  hintState,
  hintWalkRows,
} from "/runtime/readings/key-badges/hints.js";
import { keyWords, leafText, wordsText } from "/runtime/base/voice.js";
import { declareCover } from "/runtime/dom/geometry.js";
import { quickShortcutsAtom } from "/runtime/dom/keyboard/bindings.js";
import { Keys } from "/runtime/dom/keyboard/keyboard.js";
import { offerKeys, OfferedKeys } from "./keyboard-host.mjs";
import {
  Atom,
  BrowserHost,
  Context,
  Effect,
  Fiber,
  Html,
  Layer,
  Schema,
} from "/vendor/effect-ui.js";
import { getService } from "/runtime/base/document-context.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import {
  Notifications,
  announcementAtom,
  gestureAtom,
  noticeReadingAtom,
} from "/runtime/transport/notifications.js";
import { callbacksPending, nextRender } from "/runtime/lib/frame-pass.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import { after } from "node:test";

// Three letters, so a fourth link branches: a, s, da, ds.
const KEYS = ["a", "s", "d"];
// The frame's pass, once the work queued for it has run.
const frame = () => new Promise((resolve) => nextRender(resolve));
const afterTask = () => Effect.yieldNow;

// The addresses of `members`, where `held` says the code each member has shown.
const codes = (members, keys, held = {}) =>
  codedHints(
    members.map((id) => ({ id })),
    ({ id }) => id,
    new Map(Object.entries(held)),
    keys,
  ).map(({ id, code }) => `${id} ${code}`);

test("generated addresses retain members and expand the last shortest leaf", () => {
  assert.deepEqual(codes(["a", "b", "c", "d", "e"], "ad"), [
    "a aa",
    "b ad",
    "c da",
    "d dda",
    "e ddd",
  ]);
});

test("a member that has an address keeps it, and the rest take what is free", () => {
  assert.deepEqual(codes(["n", "b", "c"], "asd", { b: "s", c: "d" }), [
    "n a",
    "b s",
    "c d",
  ]);
  // The free key grows, and no held one.
  assert.deepEqual(codes(["n", "o", "b", "c"], "asd", { b: "s", c: "d" }), [
    "n aa",
    "o as",
    "b s",
    "c d",
  ]);
  assert.deepEqual(codes(["n", "b", "c"], "asd", { b: "a", c: "da" }), [
    "n s",
    "b a",
    "c da",
  ]);
  // With every key held, the last one begins codes and takes nothing alone.
  assert.deepEqual(codes(["n", "a", "b", "c"], "asd", { a: "a", b: "s", c: "d" }), [
    "n da",
    "a a",
    "b s",
    "c ds",
  ]);
  // A held code whose key the map no longer uses is dealt again.
  assert.deepEqual(codes(["a", "b"], "asd", { a: "x", b: "a" }), ["a s", "b a"]);
});

test("the address of a member out of the map goes to no other", () => {
  assert.deepEqual(codes(["n", "b"], "asd", { a: "a", b: "s" }), ["n d", "b s"]);
  const all = { a: "a", b: "s", c: "d" };
  assert.deepEqual(codes(["n", "o"], "asd", all), ["n da", "o ds"]);
  assert.deepEqual(codes(["n", "b", "c"], "asd", all), ["n aa", "b s", "c d"]);
  // The one that grew has none to come back to, and a child already shown is taken.
  assert.deepEqual(codes(["c", "p"], "asd", { ...all, n: "da" }), ["c ds", "p dd"]);
});

// The keyboard the document's root hosts, which says the key that takes a heard member.
const Root = Html.component({
  name: "Root",
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    contents(h, [Keys(h, { key: "keys" }), OfferedKeys(h, { key: "offered" })]),
});
{
  const at = document.createElement("div");
  document.body.append(at);
  const root = Effect.runFork(
    Layer.launch(BrowserHost.mount(Root, {}, at)).pipe(
      Effect.provide(documentRuntime.layer),
    ),
  );
  after(() => Effect.runPromise(Fiber.interrupt(root)));
}

// Each case's map draws its chips as a vocabulary's view does (`hintChips`), in a root of
// its own, which asks the case's session to measure as a vocabulary's layer provides it
// (`HintMeasure`).
let maps = 0;
function chipsLayer(t, state, measure) {
  maps += 1;
  const Measure = Context.Service(`FixtureHints${maps}.measure`);
  const Layered = hintChips(`FixtureHints${maps}`, state, "fixture-hints", Measure);
  const at = document.createElement("div");
  document.body.append(at);
  const root = Effect.runFork(
    Layer.launch(BrowserHost.mount(Layered, {}, at)).pipe(
      Effect.provide(Layer.succeed(Measure, measure)),
      Effect.provide(documentRuntime.layer),
    ),
  );
  t.after(async () => {
    await Effect.runPromise(Fiber.interrupt(root));
    at.remove();
  });
  return at;
}

const hintMap = (t, names) =>
  Effect.gen(function* () {
    yield* provideDocumentTestLayer(Notifications.layer(() => false));
    const state = hintState({
      id: "fixture.hint",
      choose: { title: "go there", description: "Go to the heard target" },
    });
    // How many times the layer has asked the session to measure as the tree drew.
    let asks = 0;
    const layer = chipsLayer(t, state, {
      drawn: () => {
        asks += 1;
        hints.measure.drawn();
      },
      moved: () => hints.measure.moved(),
    });
    const links = new Map();
    const link = (name) => {
      if (!links.has(name)) {
        const node = document.createElement("a");
        node.textContent = name;
        // Nothing is laid out here, so each link states its own box, and counts the
        // times it is read.
        const top = 20 + 40 * links.size;
        node.getBoundingClientRect = () => {
          boxReads += 1;
          return new DOMRect(10, top, 80, 20);
        };
        node.getClientRects = () => [node.getBoundingClientRect()];
        document.body.append(node);
        links.set(name, node);
      }
      return links.get(name);
    };
    let inView = names;
    // Links the chrome covers, the covers it declares over them (dom/geometry.js,
    // `declareCover`), and the filter on the map.
    let covered = new Set();
    /** @type {(() => void)[]} */
    let covers = [];
    let keep = () => true;
    let boxReads = 0;
    // How many times the session has read the scene, and what it read last.
    let reads = 0;
    let lastRead = [];
    const taken = [];
    const hints = createHintSession(state, {
      read: (held) => {
        reads += 1;
        lastRead = codedHints(
          inView
            .filter((name) => !covered.has(name))
            .map((name) => ({
              name,
              member: link(name),
              rect: link(name).getBoundingClientRect(),
            })),
          ({ member }) => member,
          held,
          KEYS.join(""),
        );
        return lastRead;
      },
      identity: (candidate) => candidate.member,
      kept: (candidate) => keep(candidate),
      layout: (candidates) =>
        candidates.map((candidate) => ({
          candidate,
          face: { key: candidate.name, className: "fixture-hint" },
          target: candidate.rect,
          placement: "corner",
          left: candidate.rect.left,
          top: candidate.rect.top,
        })),
      take: (candidate) => taken.push(candidate.name),
      words: {
        describe: (candidate) => `Link, ${candidate.name}`,
        all: "All hints.",
      },
    });
    // The notices a vocabulary's Command hands each step, and the session as a press
    // reaches it through one.
    const say = getService(Notifications);
    const session = {
      ...hints,
      type: (key) => hints.type(key, say),
      backOneLetter: () => hints.backOneLetter(say),
      reportMiss: (steps) => hints.reportMiss(steps, say),
      pressWalk: (command) => hints.pressWalk(command, say),
    };
    // The walk's rows in a scope over the page, as a caller's stand, so a heard target says
    // the key that takes it; a press of one goes back to the session.
    const rows = Atom.make(hintWalkRows(state));
    const withdraw = offerKeys(
      Atom.make((get) => [
        { scope: "go-to", stands: "over", title: "Hints", rows: get(rows) },
      ]),
      ({ command }) => void session.pressWalk(command),
    );
    const unmount = documentRuntime.registry.mount(rows);
    const row = (command) =>
      documentRuntime.registry.get(rows).find((one) => one.command === command);
    t.after(() => {
      unmount();
      withdraw();
      session.disarm();
      for (const node of links.values()) node.remove();
      for (const release of covers) release();
    });
    return {
      session,
      state,
      asks: () => asks,
      // The keys of the rows that run now, as an atom that follows them reads them.
      keys: () =>
        documentRuntime.registry
          .get(rows)
          .filter(({ does }) => does === "runs")
          .flatMap(({ keys }) => keys)
          .join(" ") || null,
      // A measurement, as the layer asks for one once the tree has drawn, run in the
      // frame's pass, and the draws it starts, which a chip whose seat stood takes in
      // Effect UI's flush (badge-slots.js), and the seating after them.
      paint: () =>
        Effect.gen(function* () {
          hints.measure.drawn();
          yield* Effect.promise(frame);
          yield* afterTask();
        }),
      layer,
      taken,
      links,
      show: (names) => (inView = names),
      // Takes a link off the page, as a new version does.
      leave: (name) => links.get(name).remove(),
      // Covers links with the chrome, as the panel growing over them does.
      cover: (names) => {
        covered = new Set(names);
        for (const release of covers) release();
        covers = names.map((name) => {
          const box = links.get(name).getBoundingClientRect();
          return declareCover(document.createElement("div"), () => box);
        });
      },
      boxReads: () => boxReads,
      reads: () => reads,
      // The members the scene's last reading named, with their codes.
      reading: () => lastRead.map(({ name, code }) => [name, code]),
      filter: (matches) => {
        keep = matches;
        return session.narrow();
      },
      // Moves a link down the page, as a layout that reflows it does.
      move: (name, by) => {
        const node = links.get(name);
        const box = node.getBoundingClientRect();
        node.getBoundingClientRect = () =>
          new DOMRect(box.x, box.y + by, box.width, box.height);
      },
      seat: (code) =>
        layer.querySelector(`[data-lf-hint-code="${code}"]`).closest(".lf-badge-slot"),
      tab: () => session.pressWalk("fixture.hint.next"),
      shiftTab: () => session.pressWalk("fixture.hint.previous"),
      enter: () => session.pressWalk("fixture.hint.choose"),
      canChoose: () => row("fixture.hint.choose").does === "runs",
      // The codes of the chips on screen, and the one the walk stands on.
      shown: () =>
        [...layer.querySelectorAll("[data-lf-hint-code]")]
          .filter(shows)
          .map((chip) => chip.dataset.lfHintCode),
      current: () => layer.querySelector(".lf-current")?.dataset.lfHintCode ?? null,
      // What the live region says once the keyboard has read what the case did and the
      // region's delay has run.
      heard: () =>
        Effect.gen(function* () {
          yield* afterTask();
          yield* TestClock.adjust(30);
          return readAtom(announcementAtom)?.words ?? "";
        }),
    };
  });

const hintTest = (name, names, body) =>
  effectTest(name, (t) =>
    Effect.gen(function* () {
      const map = yield* hintMap(t, names);
      yield* body(map, t);
    }),
  );

// Whether `chip` shows: it is seated in a home, and neither its seat, which its placement
// hides where it found no room unless the walk stands on it (chrome.css), nor the chip,
// which the map hides where it doesn't show, is hidden.
const shows = (chip) =>
  !chip.closest(".lf-paint-unplaced") &&
  chip.style.visibility !== "hidden" &&
  (chip.classList.contains("lf-current") ||
    chip.closest(".lf-badge-slot").style.visibility !== "hidden");

// A scroll lasts from its `scroll` event to its `scrollend`, which the case sends or
// its end does. The page also ends a scroll that no `scrollend` closes once its clock
// has been quiet for a spell (dom/arrivals.js, `SETTLE_MS`), and a starved host can
// outlast that spell between two frames, so the clock stands still for the rest of
// the case.
const scrollStarts = (t) => {
  const now = performance.now();
  t.mock.method(performance, "now", () => now);
  document.dispatchEvent(new Event("scroll"));
  t.after(scrollEnds);
};
const scrollEnds = () => document.dispatchEvent(new Event("scrollend"));

hintTest(
  "arming reads the scene once it is drawn, and offers the map's rows until then",
  ["one", "two"],
  (map) =>
    Effect.gen(function* () {
      const armed = map.session.arm();
      assert.equal(map.reads(), 0);
      assert.equal(readAtom(map.state.offered), true);
      yield* Effect.promise(() => armed);
      assert.equal(map.reads(), 1);
      yield* map.paint();
      assert.deepEqual(map.shown(), ["a", "s"]);
      assert.equal(map.reads(), 1);
    }),
);

hintTest(
  "a map whose reading finds no member stops offering its rows once read",
  [],
  (map) =>
    Effect.gen(function* () {
      const armed = map.session.arm();
      assert.equal(readAtom(map.state.offered), true);
      yield* Effect.promise(() => armed);
      assert.equal(readAtom(map.state.offered), false);
    }),
);

// The rows read the map through `get`, so the keys their scope says follow it, with no
// paint of the keys: the walk is offered until a reading finds the map empty, and Enter
// while a member is heard.
hintTest("the keys the map's rows say follow a reading that empties it", [], (map) =>
  Effect.gen(function* () {
    const reading = map.session.arm();
    assert.equal(map.keys(), "Tab Shift+Tab");
    yield* Effect.promise(() => reading);
    assert.equal(map.keys(), null);
  }),
);

hintTest(
  "the keys the map's rows say follow its walk and a typed letter",
  ["one", "two", "three", "four"],
  (map) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => map.session.arm());
      assert.equal(map.keys(), "Tab Shift+Tab");
      map.tab();
      assert.equal(map.keys(), "Tab Shift+Tab Enter");
      map.session.type("d");
      assert.equal(map.keys(), "Tab Shift+Tab");
    }),
);

hintTest(
  "a letter typed before the scene is drawn reads the map at once, and holds it",
  ["one", "two", "three", "four"],
  (map) =>
    Effect.gen(function* () {
      const armed = map.session.arm();
      map.session.type("d");
      assert.equal(map.reads(), 1);
      assert.equal(yield* map.heard(), "2 targets left.");
      yield* Effect.promise(() => armed);
      assert.equal(map.reads(), 1);
      yield* map.paint();
      assert.deepEqual(map.shown(), ["da", "ds"]);
    }),
);

hintTest(
  "a filter chosen before the scene is drawn reads the map at once, and arming's words don't cut off its own",
  ["one", "two", "three", "four"],
  (map) =>
    Effect.gen(function* () {
      const found = [];
      const armed = map.session.arm((all) => found.push(all.length));
      const kept = map.filter(({ name }) => name.startsWith("t"));
      assert.equal(map.reads(), 1);
      assert.deepEqual(
        kept.map(({ name }) => name),
        ["two", "three"],
      );
      yield* Effect.promise(() => armed);
      assert.deepEqual(found, []);
      yield* map.paint();
      assert.deepEqual(map.shown(), ["s", "da"]);
    }),
);

hintTest(
  "a letter narrows the map, one that names nothing changes nothing, and the letter that completes a code takes it",
  ["one", "two", "three", "four"],
  (map) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => map.session.arm());
      yield* map.paint();
      assert.deepEqual(map.shown(), ["a", "s", "da", "ds"]);

      map.session.type("d");
      assert.equal(yield* map.heard(), "2 targets left.");
      yield* map.paint();
      assert.deepEqual(map.shown(), ["da", "ds"]);

      map.session.type("f");
      assert.equal(
        yield* map.heard(),
        "No d f shortcut here. The current hints are unchanged.",
      );
      assert.equal(readAtom(noticeReadingAtom).visible, true);
      assert.deepEqual(readAtom(noticeReadingAtom).message, [
        leafText("No "),
        keyWords(["d", "f"]),
        leafText(" shortcut here"),
      ]);
      assert.equal(
        wordsText(readAtom(noticeReadingAtom).message),
        "No d f shortcut here",
      );
      assert.equal(readAtom(gestureAtom).moment, "miss");
      yield* map.paint();
      assert.deepEqual(map.shown(), ["da", "ds"]);
      assert.deepEqual(map.taken, []);

      // A complete code acts at once, retiring the miss notice, with no terminator or timeout.
      map.session.type("s");
      assert.deepEqual(map.taken, ["four"]);
      yield* afterTask();
      assert.equal(readAtom(noticeReadingAtom).visible, false);
    }),
);

hintTest("painting an empty hint map keeps an active miss notice alive", [], (map) =>
  Effect.gen(function* () {
    yield* Effect.promise(() => map.session.arm());
    map.session.type("x");
    assert.equal(readAtom(noticeReadingAtom).visible, true);
    assert.equal(wordsText(readAtom(noticeReadingAtom).message), "No x shortcut here");
    yield* map.paint();
    assert.equal(readAtom(noticeReadingAtom).visible, true);
    assert.equal(wordsText(readAtom(noticeReadingAtom).message), "No x shortcut here");
  }),
);

hintTest(
  "Escape gives back one letter at a time, then hands Escape on",
  ["one", "two", "three", "four"],
  (map) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => map.session.arm());
      map.session.type("d");

      assert.equal(map.session.backOneLetter(), true);
      assert.equal(yield* map.heard(), "All hints.");
      assert.equal(map.session.prefix(), "");
      yield* map.paint();
      assert.deepEqual(map.shown(), ["a", "s", "da", "ds"]);
      // Nothing left to give back: the caller's Escape takes its own next step.
      assert.equal(map.session.backOneLetter(), false);
    }),
);

hintTest(
  "Tab and Shift+Tab walk the map aloud, round from either end, and Enter takes the one heard",
  ["one", "two"],
  (map) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => map.session.arm());
      yield* map.paint();
      assert.equal(map.canChoose(), false, "Enter is offered before anything is heard");

      map.tab();
      assert.equal(yield* map.heard(), "Hint a: Link, one. Enter go there");
      yield* map.paint();
      assert.equal(map.current(), "a");
      map.tab();
      assert.equal(yield* map.heard(), "Hint s: Link, two. Enter go there");
      map.tab();
      assert.equal(yield* map.heard(), "Hint a: Link, one. Enter go there");
      map.shiftTab();
      assert.equal(yield* map.heard(), "Hint s: Link, two. Enter go there");
      yield* map.paint();
      assert.equal(map.current(), "s");

      assert.equal(map.canChoose(), true);
      map.enter();
      assert.deepEqual(map.taken, ["two"]);
    }),
);

hintTest(
  "a walk begun with Shift+Tab starts at the last target and walks back",
  ["one", "two", "three"],
  (map) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => map.session.arm());
      map.shiftTab();
      assert.equal(yield* map.heard(), "Hint d: Link, three. Enter go there");
      map.shiftTab();
      assert.equal(yield* map.heard(), "Hint s: Link, two. Enter go there");
    }),
);

hintTest(
  "a typed letter puts the walk back at the head of what it leaves",
  ["one", "two", "three", "four"],
  (map) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => map.session.arm());
      map.tab();
      map.session.type("d");
      assert.equal(map.canChoose(), false);
      map.tab();
      assert.equal(yield* map.heard(), "Hint da: Link, three. Enter go there");
    }),
);

hintTest(
  "a target that left the scene is not taken by its stale code",
  ["one", "two", "three", "four"],
  (map) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => map.session.arm());
      map.session.type("d");
      // The map is frozen while a code is part typed, so "da" still names three.
      map.show(["one", "two", "four"]);
      yield* map.paint();
      assert.deepEqual(map.shown(), ["da", "ds"]);

      map.session.type("a");
      assert.equal(
        yield* map.heard(),
        "That target is no longer visible. The hints are reset.",
      );
      assert.deepEqual(map.taken, []);
      assert.equal(map.session.prefix(), "");
      assert.deepEqual(map.reading(), [
        ["one", "a"],
        ["two", "s"],
        ["four", "ds"],
      ]);
    }),
);

hintTest(
  "a scroll holds the map as read, and its end reads the scene again",
  ["one", "two", "three"],
  (map, t) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => map.session.arm());
      yield* map.paint();
      map.tab();
      yield* map.paint();
      assert.equal(map.current(), "a");

      // While the page moves, the chips the user is reading keep their codes, and a link
      // arriving mid-scroll is not named on the frame it appears.
      scrollStarts(t);
      map.show(["bottom"]);
      yield* map.paint();
      assert.deepEqual(map.shown(), ["a", "s", "d"]);

      // At rest, the map is the scene now in view, and the heard link has left it.
      scrollEnds();
      yield* map.paint();
      assert.deepEqual(map.shown(), ["da"]);
      assert.equal(map.current(), null);
      assert.equal(map.canChoose(), false);

      // The old code of a link that scrolled away acts nowhere.
      map.session.type("s");
      assert.equal(
        yield* map.heard(),
        "No s shortcut here. The current hints are unchanged.",
      );
      assert.deepEqual(map.taken, []);
      map.session.type("d");
      map.session.type("a");
      assert.deepEqual(map.taken, ["bottom"]);
    }),
);

hintTest(
  "a miss typed before arming finishes keeps its notice and is not overwritten",
  ["one", "two"],
  (map) =>
    Effect.gen(function* () {
      const found = [];
      const armed = map.session.arm((all) => found.push(all.length));
      map.session.type("x");
      assert.equal(readAtom(noticeReadingAtom).visible, true);
      assert.equal(
        wordsText(readAtom(noticeReadingAtom).message),
        "No x shortcut here",
      );
      assert.equal(
        yield* map.heard(),
        "No x shortcut here. The current hints are unchanged.",
      );

      yield* Effect.promise(() => armed);
      assert.deepEqual(found, []);
      assert.equal(readAtom(noticeReadingAtom).visible, true);
      assert.equal(
        wordsText(readAtom(noticeReadingAtom).message),
        "No x shortcut here",
      );
    }),
);

hintTest(
  "a letter typed during a scroll hides the chips it rules out",
  ["one", "two", "three", "four"],
  (map, t) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => map.session.arm());
      yield* map.paint();
      scrollStarts(t);
      map.session.type("d");
      yield* map.paint();
      assert.deepEqual(map.shown(), ["da", "ds"]);
    }),
);

hintTest(
  "a map armed while the page is in flight shows nothing until the scroll settles",
  ["one", "two"],
  (map, t) =>
    Effect.gen(function* () {
      scrollStarts(t);
      yield* Effect.promise(() => map.session.arm());
      yield* map.paint();
      assert.deepEqual(map.shown(), []);

      map.show(["two", "three"]);
      scrollEnds();
      yield* map.paint();
      assert.deepEqual(map.shown(), ["s", "d"]);
      assert.deepEqual(
        map.reading().map(([name]) => name),
        ["two", "three"],
      );
    }),
);

hintTest(
  "a resize reads the scene again and keeps the heard hint where it still stands",
  ["one", "two"],
  (map) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => map.session.arm());
      map.tab();
      yield* map.paint();
      assert.equal(map.current(), "a");

      map.show(["one", "two", "three"]);
      window.dispatchEvent(new Event("resize"));
      yield* map.paint();
      assert.deepEqual(map.shown(), ["a", "s", "d"]);
      assert.equal(map.current(), "a");
      assert.equal(map.canChoose(), true);
    }),
);

hintTest(
  "without character routes the chips go, and the walk and Enter remain",
  ["one", "two"],
  (map, t) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => map.session.arm());
      yield* map.paint();
      documentRuntime.registry.set(quickShortcutsAtom, false);
      t.after(() => documentRuntime.registry.set(quickShortcutsAtom, true));
      yield* map.paint();
      assert.deepEqual(map.shown(), []);

      map.tab();
      assert.equal(yield* map.heard(), "Link, one. Enter go there");
      yield* map.paint();
      // The heard target's chip names the key that takes it rather than a code.
      const native = document.querySelector("[data-lf-hint-native]");
      assert.equal(native?.dataset.lfHintNative, "Enter");
      map.enter();
      assert.deepEqual(map.taken, ["one"]);
    }),
);

// Each chip stands in its seat while it hides, so a walk without character routes shows
// the next chip where it already stands rather than seating the map again at each Tab.
hintTest(
  "without character routes a walk shows each chip in the seat it stood in",
  ["one", "two", "three"],
  (map, t) =>
    Effect.gen(function* () {
      documentRuntime.registry.set(quickShortcutsAtom, false);
      t.after(() => documentRuntime.registry.set(quickShortcutsAtom, true));
      yield* Effect.promise(() => map.session.arm());
      yield* map.paint();
      const seats = [...map.layer.querySelectorAll(".lf-badge-slot")];
      assert.equal(seats.length, 3);
      const showing = () =>
        seats.filter((seat) => seat.isConnected && shows(seat.firstElementChild));
      for (const shown of [0, 1, 2]) {
        map.tab();
        yield* map.paint();
        assert.deepEqual(showing(), [seats[shown]]);
        // The one chip that names Enter is the one the walk stands on.
        const named = [...map.layer.querySelectorAll("[data-lf-hint-native]")];
        assert.deepEqual(
          named.map((chip) => chip.closest(".lf-badge-slot")),
          [seats[shown]],
        );
      }
      assert.deepEqual([...map.layer.querySelectorAll(".lf-badge-slot")], seats);
    }),
);

// A map put away before its chips are measured leaves no seat behind, as Escape typed
// in the task that armed it does.
hintTest(
  "a map disarmed before its draw is seated leaves no chip",
  ["one", "two"],
  (map) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => map.session.arm());
      map.session.measure.drawn();
      map.session.disarm();
      yield* map.paint();
      assert.deepEqual(map.shown(), []);
      assert.equal(map.layer.querySelectorAll(".lf-badge-slot").length, 0);
    }),
);

hintTest(
  "a disarmed map paints nothing and is read fresh when armed again",
  ["one", "two"],
  (map) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => map.session.arm());
      map.session.type("s");
      map.session.disarm();
      yield* map.paint();
      assert.deepEqual(map.shown(), []);

      map.show(["three"]);
      yield* Effect.promise(() => map.session.arm());
      assert.equal(map.session.prefix(), "");
      yield* map.paint();
      assert.deepEqual(map.shown(), ["a"]);
    }),
);

hintTest(
  "a filter narrows the map to the members it keeps, their codes and seats unchanged",
  ["one", "two", "three", "four"],
  (map) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => map.session.arm());
      yield* map.paint();
      const seat = map.seat("ds");
      const stood = seat.style.cssText;
      const kept = map.filter(({ name }) => name.startsWith("t"));
      assert.deepEqual(
        kept.map(({ name, code }) => [name, code]),
        [
          ["two", "s"],
          ["three", "da"],
        ],
      );
      yield* map.paint();
      assert.deepEqual(map.shown(), ["s", "da"]);
      map.filter(() => true);
      yield* map.paint();
      assert.deepEqual(map.shown(), ["a", "s", "da", "ds"]);
      assert.equal(map.seat("ds"), seat);
      assert.equal(seat.style.cssText, stood);
    }),
);

// The walk's rows and the words Go-to says of an empty map stand on whether the
// filtered map holds anyone, so a reading of that follows a re-read that empties or
// refills it even while the unfiltered scene still holds members.
hintTest(
  "a re-read that empties or refills a filtered map moves what it offers",
  ["one", "two", "three"],
  (map, t) =>
    Effect.gen(function* () {
      const offers = [];
      t.after(
        documentRuntime.registry.subscribe(map.state.offered, (on) => offers.push(on)),
      );
      yield* Effect.promise(() => map.session.arm());
      map.filter(({ name }) => name.startsWith("t"));
      yield* map.paint();
      assert.equal(map.canChoose(), false);

      for (const [scene, offered] of [
        [["one"], false],
        [["one", "two"], true],
      ]) {
        map.show(scene);
        map.session.invalidate();
        yield* map.paint();
        assert.equal(
          offers.at(-1),
          offered,
          `what the map offers once it read ${scene}`,
        );
      }
      assert.deepEqual(map.shown(), ["s"]);
    }),
);

// The draws a measurement causes, of the chips and of their seats, each ask the session
// to measure again once they commit (`HintMeasure`, `drawn`). That measurement finds the
// scene the last one read, so it writes nothing and draws nothing, and the page then
// asks for no frame and measures nothing more.
hintTest(
  "a measurement's own draws are each measured once and write nothing",
  ["one", "two"],
  (map, t) =>
    Effect.gen(function* () {
      const settled = () =>
        Effect.gen(function* () {
          for (let frames = 0; callbacksPending() && frames < 8; frames += 1)
            yield* Effect.promise(frame);
          assert.equal(callbacksPending(), false, "the page still asks for frames");
        });
      yield* Effect.promise(() => map.session.arm());
      yield* map.paint();
      yield* settled();
      let writes = 0;
      t.after(
        documentRuntime.registry.subscribe(map.state.scene.atom, () => {
          writes += 1;
        }),
      );
      // Each measurement of an armed map asks whether the document holds the keyboard
      // (dom/focus.js, `documentHoldsKeys`) once.
      const measured = t.mock.method(document, "hasFocus", () => true);
      const asked = map.asks();

      map.move("one", 100);
      map.session.invalidate();
      yield* settled();
      assert.equal(writes, 1);
      const draws = map.asks() - asked;
      assert.ok(draws > 0, "the measurement's draws asked for no measurement");
      assert.ok(
        measured.mock.callCount() <= 1 + draws,
        `${measured.mock.callCount()} measurements for one change and ${draws} draws`,
      );

      // At rest, nothing measures again.
      const measurements = measured.mock.callCount();
      for (let frames = 0; frames < 4; frames += 1) yield* afterTask();
      assert.equal(callbacksPending(), false);
      assert.equal(measured.mock.callCount(), measurements);
      assert.equal(writes, 1);
    }),
);

// A revision or an opening disclosure moves the page under an armed map with no scroll:
// each chip rides its target by its anchor, and the letters the user has read stay.
hintTest(
  "a page that moves under the map keeps every letter and the walk",
  ["one", "two", "three"],
  (map) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => map.session.arm());
      yield* map.paint();
      map.tab();
      map.tab();
      yield* map.paint();
      assert.equal(map.current(), "s");
      map.move("one", 100);
      map.show(["new", "one", "two", "three"]);
      yield* map.paint();
      assert.deepEqual(map.shown(), ["a", "s", "d"]);
      assert.equal(map.current(), "s");
      map.tab();
      assert.equal(yield* map.heard(), "Hint d: Link, three. Enter go there");
    }),
);

// A new version can take a control away under an armed map, and bring another. The key
// the user has just read takes what it was drawn beside or nothing.
hintTest(
  "a member that goes leaves its key to no other, however often the map is read",
  ["one", "two", "three"],
  (map) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => map.session.arm());
      map.tab();
      map.tab();
      yield* map.paint();
      map.show(["new", "two", "three"]);
      map.leave("one");
      yield* map.paint();
      const letters = [
        ["new", "aa"],
        ["two", "s"],
        ["three", "d"],
      ];
      assert.deepEqual(map.reading(), letters);
      assert.equal(map.current(), "s");
      window.dispatchEvent(new Event("resize"));
      yield* map.paint();
      assert.deepEqual(map.reading(), letters);

      // Armed again, the letters are dealt afresh.
      yield* Effect.promise(() => map.session.arm());
      yield* map.paint();
      assert.deepEqual(
        map.reading().map(([, code]) => code),
        ["a", "s", "d"],
      );
    }),
);

hintTest(
  "a walk redraws the chips it moves between and reads no target's box",
  ["one", "two", "three"],
  (map) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => map.session.arm());
      yield* map.paint();
      const reads = map.boxReads();
      map.tab();
      yield* map.paint();
      map.tab();
      yield* map.paint();
      assert.equal(map.current(), "s");
      assert.equal(map.boxReads(), reads);
    }),
);

// A panel view the user opens grows the chrome over targets the map named: the map is
// read again, so no chip stands for a target the user can no longer see or press.
hintTest(
  "a target the chrome comes to cover leaves the map",
  ["one", "two", "three"],
  (map) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => map.session.arm());
      yield* map.paint();
      map.tab();
      yield* map.paint();
      assert.equal(map.current(), "a");
      map.cover(["three"]);
      yield* map.paint();
      assert.deepEqual(map.reading(), [
        ["one", "a"],
        ["two", "s"],
      ]);
      assert.deepEqual(map.shown(), ["a", "s"]);
      assert.equal(map.current(), "a");
    }),
);

// An animation held at its start: `rate` zero stands there for good, and a forward
// rate whose frames this world never runs stands there until the map stops looking.
const heldAtStart = (rate) => ({
  timeline: document.timeline,
  playState: "running",
  pending: false,
  currentTime: 0,
  playbackRate: rate,
});

hintTest(
  "an animation that stands at its start without moving doesn't hold the map back",
  ["one", "two"],
  (map, t) =>
    Effect.gen(function* () {
      const animations = document.getAnimations;
      t.after(() => (document.getAnimations = animations));
      document.getAnimations = () => [heldAtStart(0)];
      yield* Effect.promise(() => map.session.arm());
      yield* map.paint();
      assert.deepEqual(map.shown(), ["a", "s"]);
    }),
);

hintTest(
  "a map disarmed while its scene is arriving stops looking",
  ["one", "two"],
  (map, t) =>
    Effect.gen(function* () {
      const animations = document.getAnimations;
      t.after(() => (document.getAnimations = animations));
      let looks = 0;
      document.getAnimations = () => {
        looks += 1;
        return [heldAtStart(1)];
      };
      map.session.arm();
      while (looks === 0) yield* Effect.promise(frame);
      map.session.disarm();
      const seen = looks;
      for (let frames = 0; frames < 4; frames++) yield* Effect.promise(frame);
      assert.equal(looks, seen);
    }),
);

hintTest(
  "taking or confirming a visible chip leaves a pressed afterimage until it finishes or re-arms",
  ["one", "two", "three", "four"],
  (map, t) =>
    Effect.gen(function* () {
      document.body.dataset.lfPresented = "";
      const originalAnimate = HTMLElement.prototype.animate;
      /** @type {{ el: HTMLElement, duration: number, finish: () => void, cancelled: boolean }[]} */
      const played = [];
      HTMLElement.prototype.animate = function (_keyframes, options) {
        let resolveFinished;
        const finished = new Promise((resolve) => (resolveFinished = resolve));
        const entry = {
          el: this,
          duration: typeof options === "object" ? Number(options.duration) : 0,
          cancelled: false,
          finish: () => resolveFinished(),
        };
        played.push(entry);
        return /** @type {Animation} */ ({
          finished,
          cancel() {
            entry.cancelled = true;
          },
          finish() {
            resolveFinished();
          },
        });
      };
      t.after(() => {
        delete document.body.dataset.lfPresented;
        HTMLElement.prototype.animate = originalAnimate;
      });

      yield* Effect.promise(() => map.session.arm());
      yield* map.paint();
      map.layer
        .querySelector(".fixture-hints")
        .style.setProperty("--lf-motion-hint-confirm", "160ms");
      map.session.type("d");
      yield* map.paint();
      map.session.type("s");
      assert.deepEqual(map.taken, ["four"]);

      // Disarming clears live chips while the afterimage finishes playing.
      map.session.disarm();
      yield* afterTask();
      assert.deepEqual(map.shown(), []);
      const ghost = map.layer.querySelector(".lf-hint-confirm");
      assert.equal(ghost?.dataset.lfHintConfirm, "ds");
      assert.deepEqual(
        [...ghost.querySelectorAll("kbd")].map((cap) => [
          cap.textContent,
          cap.dataset.lfSequenceStepState,
        ]),
        [
          ["d", "pressed"],
          ["s", "pressed"],
        ],
      );
      assert.equal(played.at(-1)?.duration, 160);

      // Finishing removes the afterimage cleanly: the afterimage tells the map's view it has
      // faded, whose draw then takes it away.
      played.at(-1).finish();
      yield* afterTask();
      yield* afterTask();
      assert.equal(map.layer.querySelector(".lf-hint-confirm"), null);

      // A chip taken by its code as the map ends (`confirm`, then the map disarmed, as a
      // page key a target wears does) flashes where it stood. A code no chip wears, and a
      // chip withheld for want of room, leave none, and arming again cancels an active
      // afterimage at once.
      const confirmed = (code, withheld = false) =>
        Effect.gen(function* () {
          yield* Effect.promise(() => map.session.arm());
          yield* map.paint();
          // Its placement hides a seat it found no room for.
          if (withheld)
            map.layer
              .querySelector(`[data-lf-hint-code="${code}"]`)
              ?.closest(".lf-badge-slot")
              ?.style.setProperty("visibility", "hidden");
          map.session.confirm(code);
          map.session.disarm();
          yield* afterTask();
          return (
            map.layer.querySelector(".lf-hint-confirm")?.dataset.lfHintConfirm ?? null
          );
        });
      assert.equal(yield* confirmed("missing"), null);
      assert.equal(yield* confirmed("a", true), null);
      assert.equal(yield* confirmed("a"), "a");
      const active = played.at(-1);
      map.session.arm();
      yield* afterTask();
      assert.equal(active.cancelled, true);
      assert.equal(map.layer.querySelector(".lf-hint-confirm"), null);
    }),
);
