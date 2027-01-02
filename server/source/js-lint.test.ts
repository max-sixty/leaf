import { assert, describe, it } from "@effect/vitest";
import { type JsLintOptions, lintJs } from "./js-lint";

const js = (code: string, options?: JsLintOptions) => {
  const found = lintJs(code, "probe.js", options);
  for (const f of found) {
    assert.isAbove(f.text.length, 0);
  }
  return found;
};

describe("source/js-lint", () => {
  it("enforces placement, scroll-write, rendering globals, randomUUID, top-level await, and children spread", () => {
    // Placements and focus
    assert.deepStrictEqual(js('focusDestination(el, "move");'), []);
    assert.deepStrictEqual(
      js("el.focus();").map((f) => f.code),
      ["js-placement"],
    );
    assert.deepStrictEqual(
      js('el["focus"]();').map((f) => f.code),
      ["js-placement"],
    );
    assert.deepStrictEqual(js("window.focus();"), []);
    assert.deepStrictEqual(
      js("el.scrollIntoView();").map((f) => f.code),
      ["js-placement"],
    );
    assert.deepStrictEqual(
      js("focusDestination(el);").map((f) => f.code),
      ["js-placement"],
    );
    assert.deepStrictEqual(
      js("const ref = focusDestination;").map((f) => f.values?.["kind"]),
      ["focus-destination-ref"],
    );
    assert.deepStrictEqual(
      js(
        'import { HtmlCommand } from "/vendor/effect-ui.js"; HtmlCommand.scrollIntoView(r);',
      ),
      [],
    );
    assert.deepStrictEqual(
      js('import { Focus } from "/runtime/leaf.js"; Focus.to(el, "move");'),
      [],
    );
    assert.deepStrictEqual(
      js('import { Focus } from "/runtime/leaf.js"; Focus.to(el);').map(
        (f) => f.values?.["kind"],
      ),
      ["focus-destination-cause"],
    );
    assert.deepStrictEqual(
      js('import { Focus } from "/runtime/leaf.js"; const f = Focus.to;').map(
        (f) => f.values?.["kind"],
      ),
      ["focus-destination-ref"],
    );
    assert.deepStrictEqual(
      js('import { scrollIntoView } from "/runtime/leaf.js"; scrollIntoView(el);'),
      [],
    );
    assert.deepStrictEqual(
      js('import { scrollIntoView } from "/runtime/leaf.js"; scrollIntoView(el);', {
        isBoundEndWidget: true,
      }).map((f) => f.code),
      ["js-scroll-write"],
    );
    assert.deepStrictEqual(
      js(
        'import { HtmlCommand } from "/vendor/effect-ui.js"; HtmlCommand.scrollIntoView(r);',
        { isBoundEndWidget: true },
      ).map((f) => f.code),
      ["js-scroll-write"],
    );
    assert.isTrue(
      js("el.scrollIntoView();")[0]!.text.includes(
        "`scrollIntoView` from `/runtime/leaf.js` or `HtmlCommand.scrollIntoView`",
      ),
    );
    assert.isTrue(
      js("el.focus();", { isPackage: false })[0]!.text.includes("dom/focus.js"),
    );
    assert.isTrue(
      js("el.scrollIntoView();", { isPackage: false })[0]!.text.includes(
        "readings/landing-scroll.js",
      ),
    );

    // Scroll writes + scrollable: "end"
    assert.deepStrictEqual(js('box.scrollTo({ top: 0, behavior: "instant" });'), []);
    assert.deepStrictEqual(
      js("box.scrollTop = 10;").map((f) => f.code),
      ["js-scroll-write"],
    );
    assert.deepStrictEqual(
      js('box["scrollTop"] = 10;').map((f) => f.code),
      ["js-scroll-write"],
    );
    assert.deepStrictEqual(
      js("box.scrollTo(0, 10);").map((f) => f.code),
      ["js-scroll-write"],
    );
    assert.deepStrictEqual(
      js("box.scrollTo({ top: 10 });").map((f) => f.code),
      ["js-scroll-write"],
    );
    assert.deepStrictEqual(
      js('box.scrollTo({ top: 999, behavior: "instant" });', {
        isBoundEndWidget: true,
      }).map((f) => f.code),
      ["js-scroll-write"],
    );

    // Rendering globals, randomUUID, top-level await (including for-await and await-using), children spread
    assert.deepStrictEqual(
      js("requestAnimationFrame(fn);").map((f) => f.code),
      ["js-rendering-global"],
    );
    assert.deepStrictEqual(
      js('window["requestAnimationFrame"](fn);').map((f) => f.code),
      ["js-rendering-global"],
    );
    assert.deepStrictEqual(
      js("new ResizeObserver(fn);").map((f) => f.code),
      ["js-rendering-global"],
    );
    assert.deepStrictEqual(
      js("crypto.randomUUID();").map((f) => f.code),
      ["js-random-uuid"],
    );
    assert.deepStrictEqual(
      js("await fetchData();").map((f) => f.code),
      ["js-top-level-await"],
    );
    assert.deepStrictEqual(
      js("for await (const x of ys) {}").map((f) => f.code),
      ["js-top-level-await"],
    );
    assert.deepStrictEqual(
      js("await using res = acquire();").map((f) => f.code),
      ["js-top-level-await"],
    );
    assert.deepStrictEqual(js("async function go() { await fetchData(); }"), []);
    assert.deepStrictEqual(
      js("h.div.children(...rows);").map((f) => f.code),
      ["js-children-spread"],
    );
    assert.deepStrictEqual(js("h.div.children(rows);"), []);
    for (const ticked of [
      'h.input.attr("checked", picked ? "" : undefined);',
      'picked ? h.input.attr("checked", "") : h.input;',
      'h.input.attrs({ type: "checkbox", checked: picked });',
    ]) {
      assert.deepStrictEqual(
        js(ticked).map((f) => f.code),
        ["js-checked-attribute"],
        ticked,
      );
    }
    assert.deepStrictEqual(js('h.input.attrs({ type: "checkbox", ...rest });'), []);
    assert.deepStrictEqual(js("h.input.checked(picked);"), []);
  });

  it("distinguishes page-wide focus listeners from element-local and window bubble listeners", () => {
    for (const pageWide of [
      'document.addEventListener("focusin", fn);',
      'window.addEventListener("focusout", fn);',
      'addEventListener("focusin", fn);',
      'document.addEventListener("focus", fn, true);',
      'globalThis.addEventListener("blur", fn, { capture: true });',
      'Stream.fromEventListener(document, "focusin");',
      'document.body.addEventListener("focusin", fn);',
      'document.documentElement.addEventListener("focusout", fn);',
      'window.document.addEventListener("focusin", fn);',
      'eventInvalidation(window, "focus", { capture: true });',
    ]) {
      assert.deepStrictEqual(
        js(pageWide).map((f) => f.code),
        ["js-focus-listener"],
        pageWide,
      );
    }

    for (const own of [
      'h.div.on("focusin", Msg.Entered()).on("focusout", ({ within }) => Msg.Left());',
      'el.addEventListener("focusin", fn);',
      'el.addEventListener("focus", fn, { capture: true });',
      'window.addEventListener("focus", fn);',
      'addEventListener("blur", fn);',
      'const events = ["focusin", "focusout"];',
      'Stream.fromEventListener(el, "focusin");',
      'eventInvalidation(window, "blur");',
    ]) {
      assert.deepStrictEqual(js(own), [], own);
    }
  });

  it("resolves later bindings across a 2000-deep expression without stack overflow and handles destructured shadows", () => {
    const code = `
        View.scrollIntoView();
        other.scrollIntoView();
        requestAnimationFrame(tick);
        import { EditorView as View } from "/vendor/editor.js";
        const requestAnimationFrame = schedule;
    `;
    const findings = js(`${Array(2000).fill("1").join(" + ")};${code}`);
    assert.deepStrictEqual(
      findings.map((f) => [f.code, f.values?.["line"]]),
      [["js-placement", 3]],
    );

    // Destructured binding targets shadow globals and are not bare global reads.
    assert.deepStrictEqual(
      js("const { a: localStorage } = opts; const [ResizeObserver] = list;"),
      [],
    );
    // Default values inside destructuring patterns ARE value reads.
    assert.deepStrictEqual(
      js("const { fn = requestAnimationFrame } = opts;").map((f) => f.code),
      ["js-rendering-global"],
    );
  });

  it("enforces high-precision package widget rules (component, state, keyboard)", () => {
    assert.deepStrictEqual(
      js("class X extends LeafElement {}").map((f) => f.code),
      ["js-widget-component"],
    );
    assert.deepStrictEqual(
      js('this.attachShadow({ mode: "open" });').map((f) => f.code),
      ["js-widget-component"],
    );
    assert.deepStrictEqual(
      js(
        'customElements.define("lf-plain", class extends HTMLElement { connectedCallback() {} });',
      ),
      [],
    );

    assert.deepStrictEqual(
      js('localStorage.setItem("k", "v");').map((f) => f.code),
      ["js-widget-state"],
    );
    assert.deepStrictEqual(
      js('window["sessionStorage"].getItem("k");').map((f) => f.code),
      ["js-widget-state"],
    );
    assert.deepStrictEqual(
      js('document.cookie = "a=1";').map((f) => f.code),
      ["js-widget-state"],
    );
    assert.deepStrictEqual(js('fetch("/api"); setInterval(tick, 1000);'), []);

    assert.deepStrictEqual(
      js('window.addEventListener("keydown", fn);').map((f) => f.code),
      ["js-widget-keyboard"],
    );
    assert.deepStrictEqual(
      js('document.addEventListener("keyup", fn);').map((f) => f.code),
      ["js-widget-keyboard"],
    );
    assert.deepStrictEqual(js('input.addEventListener("keydown", fn);'), []);
    assert.deepStrictEqual(
      js('window.addEventListener("keydown", fn);', { allowPageKeys: true }),
      [],
    );
  });

  it("reports a js-syntax error instead of returning [] on unparsable JS", () => {
    const found = js("h.div.children(...items);\nexport const broken = ;\n");
    assert.strictEqual(found.length, 1);
    assert.strictEqual(found[0]!.code, "js-syntax");
    assert.strictEqual(found[0]!.severity, "error");
    assert.strictEqual(found[0]!.values["line"], 2);
    assert.include(found[0]!.text, "JavaScript syntax error");

    // Syntax errors surface even when `onlyRules` filters to a subset of lint rules.
    const filtered = js("h.div.children(...items);\nexport const broken = ;\n", {
      onlyRules: new Set(["js-children-spread"]),
    });
    assert.deepStrictEqual(
      filtered.map((f) => [f.code, f.severity]),
      [["js-syntax", "error"]],
    );
  });
});
