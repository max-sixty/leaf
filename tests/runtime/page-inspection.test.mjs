/* What About this page draws of what its opening captured and of the source the
   page's server reads (panel/page-inspection.js): the source once read, why it isn't,
   and Retry where reading it again can help; and what each copy copies, the head's
   whole report held while the source is read. Where the dialog stands, what reaches
   the clipboard and where Show on page lands are the owner's, used in a browser
   (dev/leaf_dev/states.py, `page_about`). */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Story } from "effect/ui/testing";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Effect, HtmlCommand } from "/vendor/effect-ui.js";
import { capitalized } from "/runtime/lib/words.js";
import {
  PageInspectionNoDeps,
  RefetchSource,
  SelectReport,
  StandAbout,
} from "/runtime/panel/page-inspection.js";
import { PresentCopy, WatchCopy } from "/runtime/transport/copy-control.js";

const view = {
  revision: 3,
  observed_at: "2026-11-30T10:00:00.000Z",
  viewport: { width: 1280, height: 800 },
  color_scheme: "light",
  identity: { url: "http://localhost/page" },
  readiness: null,
  checks: null,
};
const props = (overrides = {}) => ({
  identity: [
    { label: "Link", copies: "http://localhost/page?t=x", title: "Grants access." },
  ],
  view,
  revision: 3,
  located: new Set(),
  moved: false,
  ...overrides,
});
const counts = { bytes: 10, rules: 1, declarations: 2, inline_styles: 0, important: 0 };
const source = {
  basis: { revision: 3 },
  css: { page: counts, layer: counts, sources: [], coverage: ["Page CSS only."] },
  javascript: { page: { bytes: 0, inline_scripts: 0, files: 0 }, sources: [] },
  page_widgets: [],
};

const status = HtmlLocator.role("status");
const retry = HtmlLocator.role("button", { name: "Retry source inspection" });
const texts = Locator.tag("pre");
const reportCopy = HtmlLocator.role("button", { name: "Copy diagnostics" });
/** The copy control a text's copy button is made, by the text's name and value.
 * @param {string} label
 * @param {string} value
 */
const presented = (label, value) =>
  PresentCopy({
    value,
    success: `${capitalized(label)} copied`,
    error: `${capitalized(label)} not copied · select the text to copy`,
  });
const link = presented("Link", "http://localhost/page?t=x");
const reportCopied = WatchCopy({
  from: "lf-inspection-report",
  success: "Diagnostics copied",
  error: "Diagnostics not copied. Select the report text to copy it manually.",
});

/** @param {any} s */
const statuses = (s) =>
  s.all(status).map((/** @type {any} */ node) => Locator.textOf(node));
/** @param {any} s */
const report = (s) =>
  JSON.parse(
    Locator.textOf(s.get(Locator.attr("aria-label", "Structured diagnostics"))),
  );

// Each text's copy copies the text drawn beside it (including texts inside closed
// `<details>` disclosures), and the head's copy the whole report, from where it is
// drawn. Acknowledges every copy control the view draws once the source is read.
/** @param {any} s */
const copies = (s) => {
  s.all(texts).forEach((/** @type {any} */ text) => {
    const label = text.attrs["aria-label"];
    s.expect(
      HtmlLocator.role("button", { name: `Copy ${label}`, hidden: true }),
    ).toExist();
    s.expectMount(presented(label, Locator.textOf(text)));
  });
  const whole = s.get(Locator.attr("aria-label", "Structured diagnostics"));
  assert.equal(whole.attrs.id, "lf-inspection-report");
  assert.equal(s.get(reportCopy).props?.disabled, false);
  return s.expectMount(reportCopied);
};

/** @template T @param {object} given @param {(s: any) => T} steps @returns {T} */
const scene = (given, steps) =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PageInspectionNoDeps, given);
    s.expectMount(StandAbout({}));
    return steps(s);
  }).pipe(Effect.scoped, Effect.runSync);

test("the modal opens with the user on Close", () =>
  Effect.gen(function* () {
    const s = yield* Story.make(PageInspectionNoDeps, props());
    s.keepPending("source").send({ _tag: "Opened" });
    s.expectExact(HtmlCommand.Focus).resolve(HtmlCommand.Focus, { found: true });
  }).pipe(Effect.scoped, Effect.runSync));

test("an opening reads its revision's source, its whole copy held until it is drawn", () => {
  scene(props(), (s) => {
    assert.deepEqual(
      s.current.queryInfo().map((/** @type {any} */ { name, args }) => [name, args]),
      [["source", { revision: 3 }]],
    );
    assert.deepEqual(statuses(s), ["Reading source…"]);
    s.expect(Locator.attr("aria-busy", "true")).toExist();
    s.expect(texts).toHaveCount(1);
    s.expectMount(link).expectMount(reportCopied);
    assert.equal(s.get(reportCopy).props?.disabled, true);
    s.loaded("source", source);
    assert.deepEqual(statuses(s), []);
    s.expect(Locator.text("Source captured for r3. Page CSS only.")).toExist();
    s.expect(HtmlLocator.role("region", { name: "Authored JavaScript" })).toExist();
    assert.equal(report(s).css.coverage[0], "Page CSS only.");
    assert.equal(report(s).source_pending, false);
    copies(s);
  });
});

test("a page whose server reads no source says so, and offers no retry", () => {
  scene(props({ revision: null }), (s) => {
    assert.deepEqual(
      s.current.queryInfo().map((/** @type {any} */ { args }) => args),
      [undefined],
    );
    assert.match(statuses(s)[0] ?? "", /^Source inspection is unavailable/);
    s.expect(retry).toBeAbsent();
    s.expect(HtmlLocator.role("region", { name: "Browser observation" })).toExist();
    assert.equal(report(s).basis, null);
    copies(s);
  });
});

test("a failed read says why, and Retry reads it again", () => {
  scene(props(), (s) => {
    s.expectMount(link);
    s.loadFailed("source", "Source inspection unavailable: refused");
    assert.deepEqual(statuses(s), ["Source inspection unavailable: refused"]);
    assert.equal(
      report(s).source_unavailable,
      "Source inspection unavailable: refused",
    );
    copies(s);
    // Retry reads the source again and puts the user on Close, since it goes.
    s.click(retry).expectExact(HtmlCommand.Focus, RefetchSource);
    s.resolve(HtmlCommand.Focus, { found: true }).resolve(RefetchSource, undefined);
    s.loaded("source", source);
    s.expect(retry).toBeAbsent();
    assert.deepEqual(statuses(s), []);
    copies(s);
  });
});

test("a place gone since the capture is said in the dialog", () => {
  scene(props(), (s) => {
    s.expectMount(link);
    s.loaded("source", source);
    copies(s);
    s.props(props({ moved: true }));
    assert.match(statuses(s)[0] ?? "", /^This location changed/);
  });
});

test("a refused copy of the report says so beside it, and offers the report to select", () => {
  scene(props(), (s) => {
    s.expectMount(link);
    s.loaded("source", source);
    copies(s);
    s.mounted(WatchCopy, "error");
    s.expect(
      Locator.text(
        "Diagnostics not copied. Select the report text to copy it manually.",
      ),
    ).toExist();
    s.click(HtmlLocator.role("button", { name: "Select report text" }));
    s.expectExact(SelectReport).resolve(SelectReport, undefined);
    s.mounted(WatchCopy, "copied");
    s.expect(Locator.text("Diagnostics copied")).toExist();
    s.expect(HtmlLocator.role("button", { name: "Select report text" })).toBeAbsent();
  });
});
