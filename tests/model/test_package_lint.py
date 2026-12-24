"""Unit and integration tests for Leaf's canonical CSS and JS linter.

Covers the CSS rules, the JS rules (including those of a package's widgets),
`leaf package check` end-to-end integration on starter, author, and fixture packages,
and parity between bundled packages and external author packages.
"""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import pytest

from leaf.base.schema import BUNDLED_PACKAGES
from leaf.base.state import PLUGIN_ROOT
from leaf.pages.packages import cmd_package_check, cmd_package_init
from leaf.source.css_lint import CssLintOptions, lint_css
from leaf.source.js_lint import JsLintOptions, lint_js
from leaf.source.package import read_package
from leaf.source.package_lint import lint_package


def _css(code: str, **kwargs) -> list:
    found = lint_css(code, "probe.css", CssLintOptions(**kwargs))
    for f in found:
        assert str(f), f
    return found


def _js(code: str, **kwargs) -> list:
    found = lint_js(code.encode("utf-8"), "probe.js", JsLintOptions(**kwargs))
    for f in found:
        assert str(f), f
    return found


def test_css_responsive_query_rule():
    assert _css("@container (width >= 30rem) { .a { display: grid; } }") == []
    assert _css("@media (height >= 30rem) { .a { display: grid; } }") == []
    assert (
        _css(
            "@media (width <= 40rem) { .a { display: grid; } }",
            disallow_media_width=False,
        )
        == []
    )

    media_width = _css(
        "@media (width <= 40rem) { .a { display: grid; } }",
        disallow_media_width=True,
    )
    assert [f.code for f in media_width] == ["css-responsive-query"]
    assert media_width[0].values["kind"] == "media-width"

    legacy_px = _css("@container (min-width: 640px) { .a { display: grid; } }")
    assert len(legacy_px) == 2
    assert {f.values["kind"] for f in legacy_px} == {"legacy-feature", "unit"}

    import_media = _css(
        '@import "./sub.css" screen and (max-width: 600px);',
        disallow_media_width=True,
    )
    assert len(import_media) == 3
    assert {f.values["kind"] for f in import_media} == {
        "media-width",
        "legacy-feature",
        "unit",
    }


def test_css_layout_isolation_and_z_index():
    assert _css(".layout-workspace { display: grid; }", is_layouts_css=True) == []
    assert len(_css(".layout-workspace { font-size: 1rem; }", is_layouts_css=True)) == 1
    assert len(_css(".layout-workspace .card { padding: 4px; }")) == 1
    assert (
        len(
            _css(
                ":host-context(.dark) .card { padding: 4px; }",
                is_package=True,
            )
        )
        == 1
    )

    assert _css(".local { z-index: 2; } .tok { z-index: var(--lf-z-panel); }") == []
    assert [f.code for f in _css(".high { z-index: 20; }")] == [
        "css-page-layer-z-index"
    ]
    assert [f.code for f in _css(".sci { z-index: 1e1; }")] == [
        "css-page-layer-z-index"
    ]


def test_css_hover_media_rule():
    assert (
        _css("@media (hover: hover) { .btn:hover { background: var(--lf-card); } }")
        == []
    )
    assert len(_css(".btn:hover { background: var(--lf-card); }")) == 1
    assert len(_css(".btn:hover { --lf-motion-disclosure: 1s; }")) == 1
    assert (
        len(_css("@media (hover: none) { .btn { transition: opacity 150ms; } }")) == 1
    )


def test_css_has_and_selector_cost_rules():
    assert _css(".a:has(> b) > .q { color: inherit; }") == []
    assert [f.code for f in _css(".a:has(> b) > * { color: inherit; }")] == [
        "css-has-typed-subject"
    ]
    assert [f.code for f in _css(".a:has(> .b > *) .c { color: inherit; }")] == [
        "css-has-typed-subject"
    ]
    assert _css(".a:has(> .b > .d) .c { color: inherit; }") == []
    assert _css(".a:has(> .b > *) { color: inherit; }") == []
    assert [f.code for f in _css(".a:has(> b)::placeholder { color: inherit; }")] == [
        "css-has-typed-subject"
    ]
    assert [
        f.code for f in _css("@scope (div:has(> lf-toc)) { .x { color: inherit; } }")
    ] == ["css-has-typed-subject"]

    assert [f.code for f in _css(".a:has(:focus) > .c { color: inherit; }")] == [
        "css-no-has-focus"
    ]
    # A box reads focus inside it in its own compound, as a mark on it would.
    assert _css(".a:has(> .b:focus-visible)::after { outline: none; }") == []
    assert _css(".a:has(.b .c:focus-visible) { color: inherit; }") == []
    assert [
        f.code for f in _css(".a:has(> .b:focus-visible) > .c { color: inherit; }")
    ] == ["css-no-has-focus"]
    assert [
        f.code for f in _css(".x:is(.a:has(:focus-visible) .b) { color: inherit; }")
    ] == ["css-no-has-focus"]
    assert _css(".x:is(:focus-visible, :has(:focus-visible)) { opacity: 1; }") == []
    assert [
        f.code
        for f in _css(
            ".b:nth-child(1 of .a:has(:focus-visible) .b) { color: inherit; }"
        )
    ] == ["css-no-has-focus"]
    assert "css-no-has-focus" not in [
        f.code for f in _css('.a:has([href=":focus"]) .b { color: inherit; }')
    ]
    assert [
        f.code
        for f in _css("@scope (.a:has(:focus-visible)) { .x { color: inherit; } }")
    ] == ["css-no-has-focus"]

    assert _css(".lead:has(~ .tail) { color: inherit; }") == []
    assert [f.code for f in _css("p:has(~ .tail) { color: inherit; }")] == [
        "css-has-sibling-subject"
    ]

    assert [
        f.code
        for f in _css(
            "@scope (lf-options) { :scope:has(> lf-option) { display: block; } }"
        )
    ] == ["css-has-named-anchor"]
    assert (
        _css(
            "@scope (lf-options) { :scope:where(lf-options):has(> lf-option) { display: block; } }"
        )
        == []
    )

    assert (
        _css(
            ":is(.a, .b) { color: inherit; }",
            check_selector_subject_key=True,
        )[0].code
        == "css-selector-subject-key"
    )
    assert (
        _css(
            ".a ~ .b { color: inherit; }",
            check_selector_subject_key=True,
        )[0].code
        == "css-selector-subject-key"
    )
    assert (
        _css(
            ".wrap .a ~ .b { color: inherit; }",
            check_selector_subject_key=True,
        )
        == []
    )

    assert (
        _css("button { color: inherit; }", check_widget_shadow_scoped=True)[0].code
        == "css-widget-shadow-scoped"
    )
    assert (
        _css(
            ":host(lf-demo) button { color: inherit; }", check_widget_shadow_scoped=True
        )
        == []
    )

    assert [f.code for f in _css("lf-demo:not(:defined)::before { content: ''; }")] == [
        "css-no-defined-pseudo"
    ]
    assert [f.code for f in _css("lf-demo:defined { display: block; }")] == [
        "css-no-defined-pseudo"
    ]
    assert [
        f.code
        for f in _css("@scope (lf-demo:not(:defined)) { .a { color: inherit; } }")
    ] == ["css-no-defined-pseudo"]
    assert _css("lf-demo:not([data-lf-rendered]) { display: block; }") == []

    # 1. `:has()` on `:root`, `html`, `body`, or `.lf-chrome`
    # Direct-child `body:has(> .keyed)` is allowed (#6245: avoids a body attribute
    # that forces Firefox to walk the whole document); descendant/wide forms fail.
    assert (
        _css(
            "body:has(> .lf-chrome[data-lf-annotations-hidden]) lf-toc { color: inherit; }"
        )
        == []
    )
    assert [f.code for f in _css("body:has(.lf-chrome) .x { color: inherit; }")] == [
        "css-has-typed-subject"
    ]
    assert [
        f.code for f in _css("body:has(> .lf-chrome .pin) .x { color: inherit; }")
    ] == ["css-has-typed-subject"]
    assert [f.code for f in _css("body:has(> div) .x { color: inherit; }")] == [
        "css-has-typed-subject"
    ]
    assert [f.code for f in _css(":root:has(> .modal) .x { color: inherit; }")] == [
        "css-has-typed-subject"
    ]
    assert [f.code for f in _css(".lf-chrome:has(> .bar) .x { color: inherit; }")] == [
        "css-has-typed-subject"
    ]
    # 2. `:has(> ...)` before a later compound on an unkeyed container without descendant guard
    assert [
        f.code
        for f in _css("table:has(> * > tr > th) > * > tr > td { color: inherit; }")
    ] == ["css-has-typed-subject"]
    assert (
        _css(
            "table:has(th):has(> thead > tr > th) > tbody > tr > td { color: inherit; }"
        )
        == []
    )
    assert _css(".card:has(> .head) > .body { color: inherit; }") == []
    # 3. Unkeyed `::highlight(...)`
    assert [f.code for f in _css("::highlight(lf-search) { background: yellow; }")] == [
        "css-highlight-keyed"
    ]
    assert [
        f.code for f in _css(":root::highlight(lf-search) { background: yellow; }")
    ] == ["css-highlight-keyed"]
    assert (
        _css("[data-lf-marked-words]::highlight(lf-search) { background: yellow; }")
        == []
    )
    assert _css("lf-old *::highlight(lf-search) { background: yellow; }") == []
    # 4. Focus state in ancestor compound before type-only subject
    assert [f.code for f in _css(".box:focus-within small { opacity: 1; }")] == [
        "css-focus-ancestor-type"
    ]
    assert [f.code for f in _css(":focus-within td { color: inherit; }")] == [
        "css-focus-ancestor-type"
    ]
    assert _css(".box:focus-within .help { opacity: 1; }") == []
    # 5. From-end positional pseudo without keyed/custom subject or filtered ancestor
    assert [f.code for f in _css("p:last-of-type { margin: 0; }")] == [
        "css-from-end-position"
    ]
    assert [f.code for f in _css("main li:nth-last-child(2) { margin: 0; }")] == [
        "css-from-end-position"
    ]
    assert _css("[data-lf-authored]:last-of-type { margin: 0; }") == []
    assert _css("lf-option:last-of-type { margin: 0; }") == []
    assert _css(".card > p:last-of-type { margin: 0; }") == []


@pytest.mark.parametrize(
    ("selector", "kinds"),
    [
        (":where(aside > div:has(> .v)) > small", ["unguarded-child-has"]),
        ("p:not(:has(> img)) em", ["unguarded-child-has"]),
        (":not(:has(> .b)).v > .c", []),
        (":not(:has(.b)).lf-chrome .c", ["root-has"]),
        (".frame:not(body):has(.x)", []),
        (":is(html, .a:has(.b)) .c", []),
        (":host(:focus-within) td", ["css-focus-ancestor-type"]),
        (":is(.a, .b)", ["listed-subject"]),
        (":where(.a):is(.b, .c)", []),
        (":is(.shell > main) > p ~ p", []),
        (":is(.shell main) :is(h2, h3)", []),
        (">", []),
        ("", []),
        (':" { gap: 0 }\n.b', []),
    ],
)
def test_css_reads_a_selector_inside_the_lists_that_take_it(selector, kinds):
    found = _css(f"{selector} {{ gap: 0 }}", check_selector_subject_key=True)
    assert [f.values.get("kind", f.code) for f in found] == kinds


def test_js_migrated_runtime_and_package_rules():
    # Placements and focus
    assert _js('focusDestination(el, "move");') == []
    assert [f.code for f in _js("el.focus();")] == ["js-placement"]
    assert [f.code for f in _js('el["focus"]();')] == ["js-placement"]
    assert _js("window.focus();") == []
    assert [f.code for f in _js("el.scrollIntoView();")] == ["js-placement"]
    assert [f.code for f in _js("focusDestination(el);")] == ["js-placement"]
    assert (
        _js(
            'import { HtmlCommand } from "/vendor/effect-ui.js"; HtmlCommand.scrollIntoView(r);'
        )
        == []
    )

    # Scroll writes + bound: "end"
    assert _js('box.scrollTo({ top: 0, behavior: "instant" });') == []
    assert [f.code for f in _js("box.scrollTop = 10;")] == ["js-scroll-write"]
    assert [f.code for f in _js('box["scrollTop"] = 10;')] == ["js-scroll-write"]
    assert [f.code for f in _js("box.scrollTo(0, 10);")] == ["js-scroll-write"]
    assert [f.code for f in _js("box.scrollTo({ top: 10 });")] == ["js-scroll-write"]
    assert [
        f.code
        for f in _js(
            'box.scrollTo({ top: 999, behavior: "instant" });',
            is_package=True,
            is_bound_end_widget=True,
        )
    ] == ["js-scroll-write"]

    # Rendering globals, randomUUID, top-level await, children spread
    assert [f.code for f in _js("requestAnimationFrame(fn);")] == [
        "js-rendering-global"
    ]
    assert [f.code for f in _js('window["requestAnimationFrame"](fn);')] == [
        "js-rendering-global"
    ]
    assert [f.code for f in _js("new ResizeObserver(fn);")] == ["js-rendering-global"]
    assert [f.code for f in _js("crypto.randomUUID();")] == ["js-random-uuid"]
    assert [f.code for f in _js("await fetchData();")] == ["js-top-level-await"]
    assert _js("async function go() { await fetchData(); }") == []
    assert [f.code for f in _js("h.div.children(...rows);")] == ["js-children-spread"]
    assert _js("h.div.children(rows);") == []

    # Effect UI flattens an array argument, and fails on an array inside one.
    for nested in (
        "rows.map((row) => [term(row), words(row)])",
        "[head, rows.map(draw)]",
        "many ? [head, [first, last]] : [head]",
        "many && [head, many ? rows.map(draw) : null]",
    ):
        assert [f.code for f in _js(f"h.div.children({nested});")] == [
            "js-children-nested"
        ], nested
    for flat in (
        "rows.flatMap((row) => [term(row), words(row)])",
        "head, rows.map(draw), [first, last]",
        "[head, ...rows.map(draw)]",
        "[h.p.children(rows.map(draw)), at([1, 2])]",
        "rows.map((row) => { return h.p; })",
    ):
        assert _js(f"h.div.children({flat});") == [], flat

    # A listener on the document or window that hears an element's focus reads where the
    # user is on the page; a component hears focus on its own elements, and the window's
    # own focus says whether the window has it.
    for page_wide in (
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
    ):
        assert [f.code for f in _js(page_wide)] == ["js-focus-listener"], page_wide
    for own in (
        'h.div.on("focusin", Msg.Entered()).on("focusout", ({ within }) => Msg.Left());',
        'el.addEventListener("focusin", fn);',
        'el.addEventListener("focus", fn, { capture: true });',
        'window.addEventListener("focus", fn);',
        'addEventListener("blur", fn);',
        'const events = ["focusin", "focusout"];',
        'Stream.fromEventListener(el, "focusin");',
        'eventInvalidation(window, "blur");',
    ):
        assert _js(own) == [], own


def test_js_bindings_across_a_deep_expression():
    # A flat sum is a deeply nested syntax tree. Check calls against later bindings.
    code = """
        View.scrollIntoView();
        other.scrollIntoView();
        requestAnimationFrame(tick);
        import { EditorView as View } from "/vendor/editor.js";
        const requestAnimationFrame = schedule;
    """
    findings = _js(" + ".join(["1"] * 2000) + ";" + code)
    assert [(f.code, f.values["line"]) for f in findings] == [("js-placement", 3)]


def test_js_high_precision_package_widget_rules():
    # Component: LeafElement / attachShadow flagged; plain custom elements allowed
    assert [f.code for f in _js("class X extends LeafElement {}", is_package=True)] == [
        "js-widget-component"
    ]
    assert [
        f.code for f in _js('this.attachShadow({ mode: "open" });', is_package=True)
    ] == ["js-widget-component"]
    assert (
        _js(
            'customElements.define("lf-plain", class extends HTMLElement { connectedCallback() {} });',
            is_package=True,
        )
        == []
    )

    # State: browser storage flagged; plain fetch/timers allowed
    assert [
        f.code for f in _js('localStorage.setItem("k", "v");', is_package=True)
    ] == ["js-widget-state"]
    assert [
        f.code for f in _js('window["sessionStorage"].getItem("k");', is_package=True)
    ] == ["js-widget-state"]
    assert [f.code for f in _js('document.cookie = "a=1";', is_package=True)] == [
        "js-widget-state"
    ]
    assert _js('fetch("/api"); setInterval(tick, 1000);', is_package=True) == []

    # Keyboard: global window/document key listeners flagged; element-local combobox allowed
    assert [
        f.code for f in _js('window.addEventListener("keydown", fn);', is_package=True)
    ] == ["js-widget-keyboard"]
    assert [
        f.code for f in _js('document.addEventListener("keyup", fn);', is_package=True)
    ] == ["js-widget-keyboard"]
    assert _js('input.addEventListener("keydown", fn);', is_package=True) == []


def test_package_check_and_copy_parity(tmp_path: Path):
    # 1. Starter package passes with zero lint findings.
    starter = tmp_path / "clean-kit"
    cmd_package_init(starter, widgets=("lf-choice",))
    clean = cmd_package_check(starter, render=False)
    assert clean["status"] == 0
    assert clean["findings"] == []

    # 2. `chrome.css` and sheets it imports keep viewport media queries allowed.
    (starter / "styles").mkdir(exist_ok=True)
    (starter / "styles" / "chrome-part.css").write_text(
        "@media (width <= 40rem) { [part~='panel'] { --lf-r: 4px; } }\n"
    )
    (starter / "chrome.css").write_text('@import "./styles/chrome-part.css";\n')
    assert cmd_package_check(starter, render=False)["findings"] == []

    # 3. Violations surface as structured advice with no prose duplicated in `values`.
    (starter / "defaults.css").write_text(
        "@media (max-width: 600px) { lf-choice { z-index: 99; } }\n"
    )
    (starter / "widgets" / "lf-choice.js").write_text(
        "class Choice extends LeafElement {}\n"
        'localStorage.setItem("x", "1");\n'
        'window.addEventListener("keydown", () => {});\n'
    )
    dirty = cmd_package_check(starter, render=False)
    assert dirty["status"] == 0
    codes = {f["code"] for f in dirty["findings"]}
    assert {
        "css-responsive-query",
        "css-page-layer-z-index",
        "js-widget-component",
        "js-widget-state",
        "js-widget-keyboard",
    } <= codes
    for finding in dirty["findings"]:
        assert "message" not in finding["values"], finding
        assert finding["text"]

    # 4. Copying a bundled package (`default`) elsewhere produces the exact same 0 findings.
    copied_default = tmp_path / "default-copy"
    shutil.copytree(BUNDLED_PACKAGES / "default", copied_default)
    assert lint_package(read_package(copied_default)) == []

    # 5. Author-style test fixtures pass without false positives on plain custom elements
    #    or combobox key handlers.
    fixtures = PLUGIN_ROOT / "tests/fixtures/packages"
    for pkg in sorted(p for p in fixtures.iterdir() if p.is_dir()):
        findings = lint_package(read_package(pkg))
        false_positives = [
            f for f in findings if f.code in {"js-widget-keyboard", "js-widget-state"}
        ]
        assert false_positives == [], (pkg.name, false_positives)
        # Note: `controls/widgets/lf-select.js` intentionally simulates a third-party
        # shadow-DOM component with `attachShadow`, so only `controls` triggers that one.
        if pkg.name != "controls":
            assert [f for f in findings if f.code == "js-widget-component"] == [], (
                pkg.name,
                findings,
            )


def test_package_check_names_a_declaration_a_browser_drops(tmp_path: Path):
    """The widget it styles can stay hidden or unreadable with nothing else saying so,
    and the rest of the sheet still composes."""
    package = tmp_path / "kit"
    cmd_package_init(package, ("lf-choice",))
    (package / "defaults.css").write_text("lf-choice { color red; margin: 0; }\n")
    checked = cmd_package_check(package, render=False)
    assert checked["status"] == 0
    assert [f["code"] for f in checked["findings"]] == ["css-dropped"]


def test_bound_end_registry_from_composition(tmp_path: Path):
    pkg = tmp_path / "feed-kit"
    pkg.mkdir()
    (pkg / "registry.json").write_text(
        json.dumps(
            {
                "lf-feed": {
                    "description": "Bounded live feed.",
                    "bound": "end",
                    "example": '<lf-feed id="feed"></lf-feed>',
                }
            }
        )
    )
    (pkg / "widgets").mkdir()
    (pkg / "widgets" / "lf-feed.js").write_text(
        'export function bump(el) { el.scrollTo({ top: 999, behavior: "instant" }); }\n'
    )
    res = cmd_package_check(pkg, render=False)
    assert res["status"] == 0
    assert any(f["code"] == "js-scroll-write" for f in res["findings"])


def test_page_check_lints_local_packages_and_page_widgets(tmp_path: Path, monkeypatch):
    """`page check` runs canonical CSS/JS lint on local packages copied into the page
    and on `page/widgets/*.js`, without policing ordinary page scripts outside `widgets/`."""
    from leaf.pages.validation.command import cmd_check
    from leaf.pages.vendoring import cmd_init

    pkg = tmp_path / "demo-kit"
    (pkg / "widgets").mkdir(parents=True)
    (pkg / "registry.json").write_text(
        json.dumps(
            {
                "lf-chip": {
                    "description": "A demo chip.",
                    "example": '<lf-chip id="c1"></lf-chip>',
                }
            }
        )
    )
    (pkg / "defaults.css").write_text(
        "@media (max-width: 600px) { lf-chip { display: block; } }\n"
    )
    (pkg / "widgets" / "lf-chip.js").write_text(
        "export const x = h.div.children(...items);\n"
    )

    monkeypatch.chdir(tmp_path)
    page = tmp_path / "demo-page"
    assert cmd_init(page, ("reading", "./demo-kit"))["packages"] == [
        "reading",
        "./package-copies/demo-kit",
    ]
    (page / "index.html").write_text(
        "<!doctype html><html><head><title>Demo</title></head><body><main>"
        '<h1 id="t">Demo</h1><lf-chip id="c1"></lf-chip>'
        "</main></body></html>"
    )
    # Page-local widget module is linted; ordinary page helper script is not.
    (page / "page" / "widgets").mkdir(parents=True)
    (page / "page" / "registry.json").write_text(
        json.dumps(
            {
                "lf-local": {
                    "description": "A page-local widget.",
                    "example": '<lf-local id="l1"></lf-local>',
                }
            }
        )
    )
    (page / "page" / "widgets" / "lf-local.js").write_text(
        'window.addEventListener("keydown", () => {});\n'
    )
    (page / "page" / "helper.js").write_text(
        "export const saved = localStorage.getItem('demo');\n"
    )

    codes = {f["code"] for f in cmd_check(page, render=False)["findings"]}
    assert {"css-responsive-query", "js-children-spread", "js-widget-keyboard"} <= codes
    assert "js-widget-state" not in codes
