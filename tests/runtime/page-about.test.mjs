import assert from "node:assert/strict";
import test from "node:test";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Effect, HtmlCommand } from "/vendor/effect-ui.js";
import {
  AboutPage,
  KeepPlace,
  browserName,
  detailsText,
  pageDetails,
  redacted,
} from "/runtime/panel/page-about.js";
import { shareUrl } from "/runtime/state/context.js";
import { PresentCopy } from "/runtime/transport/copy-control.js";

const get = /** @type {any} */ (() => null);
/** @param {number} count @param {string} message */
const raised = (count, message) =>
  Array.from({ length: count }, (_, id) => ({
    id,
    message,
    at: Date.parse("2026-12-23T22:41:00"),
    press: null,
  }));
/** @param {any[]} errors */
const errorLines = (errors) =>
  detailsText(pageDetails(get, errors))
    .split("\n")
    .filter((line) => /error/i.test(line));

test("a browser is named by its own agent string, and what it doesn't say is left out", () => {
  const WEBKIT = "AppleWebKit/605.1.15 (KHTML, like Gecko)";
  const CHROME = "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0";
  const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";
  const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";
  const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)";
  const ANDROID = "Mozilla/5.0 (Linux; Android 10; K)";
  for (const [agent, touchPoints, name] of /** @type {[string, number, string][]} */ ([
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:162.0) Gecko/20100101 Firefox/162.0",
      0,
      "Firefox 162 on macOS",
    ],
    [`${MAC} ${WEBKIT} Version/26.2 Safari/605.1.15`, 0, "Safari 26 on macOS"],
    [`${MAC} ${WEBKIT} Version/26.2 Safari/605.1.15`, 5, "Safari 26 on iOS"],
    [
      `${PHONE} ${WEBKIT} Version/26.2 Mobile/15E148 Safari/604.1`,
      5,
      "Safari 26 on iOS",
    ],
    [
      `${PHONE} ${WEBKIT} CriOS/143.0 Mobile/15E148 Safari/604.1`,
      5,
      "Chrome 143 on iOS",
    ],
    [`${WINDOWS} ${CHROME} Safari/537.36 Edg/143.0.0.0`, 0, "Edge 143 on Windows"],
    [`${WINDOWS} ${CHROME} Safari/537.36 OPR/125.0.0.0`, 0, "Opera 125 on Windows"],
    [`${ANDROID} ${CHROME} Mobile Safari/537.36`, 5, "Chrome 143 on Android"],
    ["Mozilla/5.0 (X11; Linux x86_64) Something/3", 0, "Linux"],
    ["Something/3", 0, ""],
  ]))
    assert.equal(browserName(agent, touchPoints), name, agent);
});

test("a shared link carries the page's access with the view and passage the user is on", (t) => {
  // A reload leaves the address without its access key, which the page's root keeps.
  const at = location.href;
  t.after(() => history.replaceState(null, "", at));
  history.replaceState(null, "", "/versions/v1.html?view=reading#p30");
  const link = new URL(shareUrl(`${location.origin}/?t=key`));
  assert.equal(link.pathname, "/versions/v1.html");
  assert.deepEqual(Object.fromEntries(link.searchParams), {
    view: "reading",
    t: "key",
  });
  assert.equal(link.hash, "#p30");
});

test("an error's words lose links, paths and the page's names, and keep the rest", () => {
  const names = [
    "bakery.local",
    "Spring prices",
    "Spring prices / rye",
    "Rye  costs",
    "",
  ];
  for (const [message, left] of [
    ["Image not added — Failed to fetch", null],
    ["Only image/png and image/jpeg pictures", null],
    ["loaf.png is over 10 MB", null],
    ["Sent 3/4 and/or lost", null],
    ["Failed: http://127.0.0.1:80/p/?t=k-1#a, again", "Failed: (removed) again"],
    ["No file:///Users/ann/loaf.png here", "No (removed) here"],
    ["No /Users/ann lee/My Bakery/rye loaf.png: denied", "No (removed): denied"],
    ["Read “/home/ann/prices.csv”", "Read “(removed)”"],
    ["Read ~/bakery/prices.csv", "Read (removed)"],
    ["Read C:\\Users\\ann\\prices.csv", "Read (removed)"],
    ["Read pages/bakery/index.html", "Read (removed)"],
    ["No '/Users/ann lee/My Bakery' because denied", "No '(removed)"],
    ["No C:\\Users\\Ann Lee\\My Bakery: denied", "No (removed): denied"],
    ["“/Users/ann/a, b/Rye plan” is gone", "“(removed)” is gone"],
    [
      "x is not a function\n at row (http://127.0.0.1:80/p/x.js?t=k:12:5)\n at async /p/x.js:1:2",
      "x is not a function at row ((removed) at async (removed):1:2",
    ],
    ["See [the plan](http://127.0.0.1:80/p/?t=k)", "See [the plan]((removed)"],
    ["Save / discard", null],
    ["“Spring prices” left bakery.local:8000", "“(removed)” left (removed):8000"],
    ["“Spring prices / rye” wasn’t sent", "“(removed)” wasn’t sent"],
    ["Nothing reached Rye  costs", "Nothing reached (removed)"],
    ["Two\n  lines", "Two lines"],
  ])
    assert.equal(redacted(/** @type {string} */ (message), names), left ?? message);
});

test("a long list of errors says its newest few, cut, and how many more there were", () => {
  const lines = errorLines(raised(8, "x".repeat(400)));
  assert.deepEqual(lines, [
    ...Array(5).fill(`Error at 22:41: ${"x".repeat(150)}…`),
    "Earlier errors: 3 not listed",
  ]);
  assert.equal(errorLines(raised(6, "x")).at(-1), "Earlier errors: 1 not listed");
  assert.equal(errorLines(raised(5, "x")).length, 5);
});

test("the longest details still fit the address GitHub opens", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AboutPage, {
      opening: {
        key: 1,
        details: pageDetails(get, raised(8, "價".repeat(400))),
        rows: [],
        place: null,
      },
    });
    s.expectExact(HtmlCommand.Focus).resolve(HtmlCommand.Focus, {
      found: true,
    });
    s.expectMount(KeepPlace({ key: 1 }));
    s.expectMount(PresentCopy);
    const link = s.get(HtmlLocator.role("link", { name: "Open an issue" }));
    // GitHub answered 8,100 characters and refused 8,190 in December 2026. What the
    // page adds to these, its Leaf, browser and packages, takes a few hundred.
    assert.ok(String(link.attrs.href).length < 7_600, String(link.attrs.href).length);
  }).pipe(Effect.scoped, Effect.runSync));
