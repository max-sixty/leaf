/* What About this page draws of what its opening captured and of the source the
   page's server reads (panel/page-inspection.js): the source once read, why it isn't,
   and Retry where reading it again can help; and what each copy copies, the head's
   whole report held while the source is read. Where the dialog stands, what reaches
   the clipboard and where Show on page lands are the owner's, used in a browser
   (dev/leaf_dev/states.py, `page_about`). */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Story } from "effect/ui/testing";
import { Effect, HtmlCommand } from "/vendor/effect-ui.js";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { clockTime } from "/runtime/lib/clock-time.js";
import { TitleWhereCut } from "/runtime/lib/tooltip.js";
import { capitalized } from "/runtime/lib/words.js";
import {
  AboutOpening,
  ChromeMessage,
  ChromeRoot,
  ReportAboutError,
  ShowOnPage,
} from "/runtime/document-root.js";
import {
  CaptureOpening,
  CheckShowTarget,
  DismissAbout,
  DressCode,
  PageInspectionEvents,
  PageInspectionMessage,
  PageInspectionNoDeps,
  RefetchSource,
  SelectReport,
  StandLayer,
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
const makeOpening = (overrides = {}) => ({
  identity: [
    {
      label: "Link",
      copies: "http://localhost/page?t=x",
      title: "Grants access.",
      facts: null,
    },
    {
      label: "Page version",
      copies: "Page version\nrevision: 3",
      title: "",
      facts: [{ label: "Revision", value: "3" }],
    },
  ],
  view,
  revision: 3,
  located: new Map(),
  ...overrides,
});
const counts = { bytes: 10, rules: 1, declarations: 2, inline_styles: 0, important: 0 };
const source = {
  basis: { revision: 3 },
  css: { page: counts, layer: counts, sources: [], coverage: ["Page CSS only."] },
  javascript: {
    page: { bytes: 0, inline_scripts: 0, files: 0 },
    sources: [],
    coverage: [],
  },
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
const pageVersion = presented("Page version", "Page version\nrevision: 3");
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
    const value = Locator.textOf(text);
    s.expect(
      HtmlLocator.role("button", { name: `Copy ${label}`, hidden: true }),
    ).toExist();
    s.expectMount(presented(label, value));
    if (text.attrs.class?.includes("lf-inspection-json")) {
      s.expectMount(DressCode({ value }));
    }
  });
  const whole = s.get(Locator.attr("aria-label", "Structured diagnostics"));
  assert.equal(whole.attrs.id, "lf-inspection-report");
  assert.equal(s.get(reportCopy).props?.disabled, false);
  return s.expectMount(reportCopied);
};

/** Start a `PageInspectionNoDeps` story past initial capture and Close focus. */
const openStory = (intent = () => true) =>
  Effect.gen(function* () {
    const story = yield* Story.make(PageInspectionNoDeps, { intent });
    story.expectExact(CaptureOpening);
    assert.equal(story.model.opening, null);
    story
      .resolve(
        CaptureOpening,
        PageInspectionMessage.Captured({ opening: makeOpening() }),
      )
      .expectExact(HtmlCommand.Focus)
      .resolve(HtmlCommand.Focus, { found: true })
      .keepPending("source");
    assert.notEqual(story.model.opening, null);
    return story;
  });

/** @template T @param {object} overrides @param {(s: any) => T} steps @returns {T} */
const scene = (overrides, steps) =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PageInspectionNoDeps, { intent: () => true });
    const opening = makeOpening(overrides);
    s.expectExact(CaptureOpening)
      .resolve(CaptureOpening, PageInspectionMessage.Captured({ opening }))
      .expectExact(HtmlCommand.Focus)
      .resolve(HtmlCommand.Focus, { found: true });
    s.expectMount(StandLayer({}));
    for (const entry of opening.identity) {
      if (!entry.facts) {
        s.expectMount(
          Locator.and(Locator.tag("pre"), Locator.attr("aria-label", entry.label)),
          TitleWhereCut({}),
        );
      }
    }
    return steps(s);
  }).pipe(Effect.scoped, Effect.runSync);

test("opening runs CaptureOpening before drawing dialog, focuses Close, and cancels if intent expired", () =>
  Effect.gen(function* () {
    yield* openStory();

    const cancelled = yield* Story.make(PageInspectionNoDeps, { intent: () => false });
    cancelled
      .expectExact(CaptureOpening)
      .resolve(CaptureOpening, PageInspectionMessage.CaptureCancelled())
      .emitted(PageInspectionEvents.RequestedClose());

    scene({}, (s) => {
      s.expectMount(link).expectMount(pageVersion);
      s.loaded("source", source);
      assert.equal(
        s.get(HtmlLocator.role("dialog", { name: "About this page" })).props?.open,
        "modal",
      );
      copies(s);
    });
  }).pipe(Effect.scoped, Effect.runSync));

test("close and show-on-page route through commands and ChromeRoot error boundaries", () =>
  Effect.gen(function* () {
    const target = document.createElement("p");
    const intent = () => true;
    const closeStory = yield* openStory(intent);
    // Dismissal closes the dialog by its draw and hands the user back once that draw
    // has committed; the dialog's `close` then ends the opening.
    closeStory
      .send(PageInspectionMessage.Dismissed())
      .expectExact(DismissAbout)
      .resolve(DismissAbout, undefined);
    assert.equal(closeStory.model.closing, true);
    closeStory
      .send(PageInspectionMessage.Closed())
      .emitted(PageInspectionEvents.RequestedClose());

    const observation = { at: "#target" };
    const movedStory = yield* openStory(intent);
    movedStory.send(PageInspectionMessage.PressedShow({ observation }));
    assert.equal(movedStory.model.closing, false);
    movedStory
      .expectExact(CheckShowTarget)
      .resolve(CheckShowTarget, PageInspectionMessage.LocationChanged());
    assert.equal(movedStory.model.moved, true);
    assert.equal(movedStory.model.closing, false);

    const showStory = yield* openStory(intent);
    showStory
      .send(PageInspectionMessage.PressedShow({ observation }))
      .expectExact(CheckShowTarget)
      .resolve(
        CheckShowTarget,
        PageInspectionMessage.ReadyToShow({ target, revision: 3, intent }),
      )
      .emitted(PageInspectionEvents.RequestedShow({ target, revision: 3, intent }));
    assert.equal(showStory.model.closing, true);

    const chrome = yield* Story.make(ChromeRoot, {});
    chrome
      .send(ChromeMessage.ShowRequested({ target, revision: 3, intent }))
      .expectExact(AboutOpening.set(null), ShowOnPage)
      .resolve(AboutOpening.set(null), undefined)
      .resolve(ShowOnPage, undefined);
    chrome
      .send(ChromeMessage.AboutLoadFailed({ error: new Error("chunk failed") }))
      .expectExact(AboutOpening.set(null), ReportAboutError);
    assert.equal(chrome.pending[1].command.args.report, false);
    chrome
      .resolve(AboutOpening.set(null), undefined)
      .resolve(ReportAboutError, undefined);
    chrome
      .send(ChromeMessage.AboutFailed({ error: new Error("render failed") }))
      .expectExact(AboutOpening.set(null), ReportAboutError);
    assert.equal(chrome.pending[1].command.args.report, true);
    chrome
      .resolve(AboutOpening.set(null), undefined)
      .resolve(ReportAboutError, undefined);
  }).pipe(Effect.scoped, Effect.runSync));

test("an opening reads its revision's source, its whole copy held until it is drawn", () => {
  scene({}, (s) => {
    assert.deepEqual(
      s.current.queryInfo().map((/** @type {any} */ { name, args }) => [name, args]),
      [["source", { revision: 3 }]],
    );
    assert.deepEqual(statuses(s), ["Reading source…"]);
    s.expect(Locator.attr("aria-busy", "true")).toExist();
    s.expect(texts).toHaveCount(1);
    s.expectMount(link).expectMount(pageVersion).expectMount(reportCopied);
    assert.equal(s.get(reportCopy).props?.disabled, true);
    s.loaded("source", source);
    assert.deepEqual(statuses(s), []);
    s.expect(Locator.text("Source captured for r3")).toExist();
    s.expect(Locator.text("Page CSS only.")).toExist();
    s.expect(HtmlLocator.role("region", { name: "Authored JavaScript" })).toExist();
    assert.equal(report(s).css.coverage[0], "Page CSS only.");
    assert.equal(report(s).source_pending, false);
    copies(s);
  });
});

test("a page whose server reads no source says so, and offers no retry", () => {
  scene({ revision: null }, (s) => {
    assert.deepEqual(
      s.current.queryInfo().map((/** @type {any} */ { args }) => args),
      [undefined],
    );
    assert.match(statuses(s)[0] ?? "", /^Source inspection is unavailable/);
    s.expect(retry).toBeAbsent();
    s.expect(HtmlLocator.role("region", { name: "This tab at opening" })).toExist();
    assert.equal(report(s).basis, null);
    s.expectMount(pageVersion);
    copies(s);
  });
});

test("a failed read says why, and Retry reads it again", () => {
  scene({}, (s) => {
    s.expectMount(link).expectMount(pageVersion);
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
  const observation = { at: "#moved", over: 12 };
  const movedView = {
    ...view,
    checks: {
      reading: {
        checks: {
          horizontal_overflow_px: 12,
          overflowing_regions: [observation],
          scrollbar_clearance: [],
          shrunk_labels: { threshold_px: 10, drawings: [] },
        },
        layout: { arrangement: [] },
      },
    },
  };
  scene(
    {
      view: movedView,
      located: new Map([[observation, new WeakRef(document.createElement("div"))]]),
    },
    (s) => {
      s.expectMount(link).expectMount(pageVersion);
      s.loaded("source", source);
      copies(s);
      s.click(HtmlLocator.role("button", { name: "Show on page" }))
        .expectExact(CheckShowTarget)
        .resolve(CheckShowTarget, PageInspectionMessage.LocationChanged());
      assert.match(statuses(s)[0] ?? "", /^This location changed/);
    },
  );
});

test("a refused copy of the report says so beside it, and offers the report to select", () => {
  scene({}, (s) => {
    s.expectMount(link).expectMount(pageVersion);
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
    s.expect(
      Locator.text(
        "Diagnostics not copied. Select the report text to copy it manually.",
      ),
    ).toBeAbsent();
    s.expect(HtmlLocator.role("button", { name: "Select report text" })).toBeAbsent();
  });
});

test("formats facts by kind, pluralizes counts, and seats Copy inside JSON code blocks", () => {
  const installed = "2026-12-16T19:11:17-08:00";
  const richView = {
    ...view,
    checks: {
      reading: {
        checks: {
          horizontal_overflow_px: 0,
          overflowing_regions: [],
          scrollbar_clearance: [],
          shrunk_labels: {
            threshold_px: 10,
            drawings: [{ at: "#chart", labels: 1, drawn: 8, set: 12, words: "Axis" }],
          },
        },
        layout: { arrangement: [] },
      },
    },
  };
  const richSource = {
    ...source,
    javascript: {
      page: { bytes: 512, inline_scripts: 1, files: 0 },
      sources: [
        { path: "index.html", line: 4, owner: "page", kind: "script", bytes: 512 },
        { path: "a.js", line: 1, owner: "layer", kind: "file", bytes: 512 },
        { path: "b.js", line: 1, owner: "layer", kind: "file", bytes: 1024 },
      ],
      coverage: [],
    },
  };
  scene(
    {
      view: richView,
      identity: [
        {
          label: "Agent session",
          copies: "Agent session\nname: Survey\nid: abc-123\nrunning: true",
          title: "",
          facts: [
            { label: "Name", value: "Survey" },
            { label: "ID", value: "abc-123", kind: "code" },
            { label: "Running", value: "true", kind: "boolean" },
            { label: "Dirty", value: "false", kind: "boolean" },
            { label: "Installed", value: installed, kind: "time" },
            { label: "Event sequence", value: "1024", kind: "number" },
          ],
        },
      ],
    },
    (s) => {
      s.expectMount(
        presented(
          "Agent session",
          "Agent session\nname: Survey\nid: abc-123\nrunning: true",
        ),
      );
      s.expectMount(presented("ID", "abc-123"));
      s.expect(HtmlLocator.role("button", { name: "Copy ID" })).toExist();
      s.expect(HtmlLocator.role("button", { name: "Copy Name" })).toBeAbsent();
      s.expect(HtmlLocator.role("button", { name: "Copy Running" })).toBeAbsent();
      s.expect(Locator.text("Survey")).toExist();
      s.expect(Locator.text("Yes")).toExist();
      s.expect(Locator.text("No")).toExist();
      s.expect(Locator.text(clockTime(installed))).toExist();
      s.expect(Locator.text((1024).toLocaleString())).toExist();
      const installedTime = s.get(Locator.attr("datetime", installed));
      assert.equal(installedTime.attrs.title, installed);

      assert.equal(
        s.get(
          Locator.and(
            Locator.className("lf-inspection-fact-value"),
            Locator.text("Survey"),
          ),
        ).tag,
        "span",
      );
      assert.equal(
        s.get(
          Locator.and(
            Locator.className("lf-inspection-fact-value"),
            Locator.text("abc-123"),
          ),
        ).tag,
        "code",
      );
      s.loaded("source", richSource);
      for (const path of ["index.html:4", "a.js", "b.js"]) {
        s.expectMount(
          Locator.and(Locator.className("lf-inspection-path"), Locator.text(path)),
          TitleWhereCut({}),
        );
      }
      s.expect(Locator.text("2.0 KB · 1 page source · 2 layer sources")).toExist();
      s.expect(Locator.text("Files")).toExist();
      s.expect(Locator.text("export · 1280 × 800 px · light")).toBeAbsent();
      s.expect(Locator.text("r3 · 1280 × 800 px · light")).toExist();
      s.expect(Locator.text(clockTime(richView.observed_at))).toExist();
      s.expect(
        Locator.text(": 1 label; smallest 8 px, authored 12 px; “Axis”"),
      ).toExist();
      const codeCopies = s.all(Locator.className("lf-inspection-code-copy"));
      assert.equal(codeCopies.length, 3);
      for (const button of codeCopies) assert.equal(button.attrs["data-lf-bar"], "");
      assert.equal(s.all(Locator.className("language-json")).length, 3);
      copies(s);
    },
  );
});
