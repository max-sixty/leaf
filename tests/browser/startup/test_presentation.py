"""How a page dresses what it shows: immediate reading, link treatment
and reduced motion beyond light DOM, reading regions, and the effective colour
scheme."""

import re

import pytest
from interact_support import wait_for
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_cases_navigation import data_projection_page
from render_harness import (
    PANEL,
    hold_routes,
    holding,
    leaf_page,
    open_page,
    rendered,
    stamp_page,
    wait_for_revision,
    watched,
)

from browser.startup import _hold_startup
from leaf.records import page_data as page_data_model
from leaf.serving import user_views as user_views_model
from leaf.source.render_checks import wait_until_ready
from leaf_dev.browser import scroll_settled

pytestmark = pytest.mark.shifts_unsurveyed


@pytest.mark.parametrize(
    ("width", "has_touch"), [(390, True), (740, True), (800, False), (1724, False)]
)
def test_the_document_is_readable_before_runtime_at_its_authored_position(
    browser, serve, width, has_touch
):
    """The page is readable from the first paint, before the runtime loads, and
    mounting the runtime moves none of its authored layout."""
    context = browser.new_context(
        viewport={"width": width, "height": 900}, has_touch=has_touch
    )
    page = context.new_page()
    watched(page)
    with hold_routes(page, "**/api/state*") as boot:
        with page.expect_request("**/api/state*"):
            page.goto(
                serve(leaf_page("Startup", "<h1>Startup</h1>")), wait_until="commit"
            )
        expect(page.locator("h1")).to_be_visible()
        initial = page.locator("body > main").bounding_box()
        assert boot, "the positive control did not hold the initial state read"
    wait_until_ready(page)
    presented = page.locator("body > main").bounding_box()
    assert {key: presented[key] for key in ("x", "y", "width")} == pytest.approx(
        {key: initial[key] for key in ("x", "y", "width")}, abs=1
    ), "runtime startup moved the shell"
    expect(page.locator(PANEL)).to_have_count(1)
    expect(page.locator("h1")).to_be_visible()
    assert page.locator("body > main").bounding_box()["y"] == pytest.approx(0, abs=1)
    assert page.locator("body").bounding_box()["height"] == pytest.approx(900, abs=1)


@pytest.mark.parametrize("kind", ["popover", "modal"])
def test_a_native_surface_opened_before_modules_stays_above_leaf(browser, serve, kind):
    """Native controls work while the runtime loads. Its arrival doesn't cover their
    surface, and geometry reads the surface above Leaf."""
    if kind == "popover":
        control = '<button id="open" popovertarget="early">Open menu</button>'
        surface = '<div id="early" popover><button popovertarget="early" popovertargetaction="hide">Close surface</button></div>'
    else:
        control = '<button id="open" commandfor="early" command="show-modal">Open dialog</button>'
        surface = '<dialog id="early"><button commandfor="early" command="close">Close surface</button></dialog>'
    source = leaf_page("Early native surface", control + surface)
    source = source.replace(
        "</head>",
        "<style>#early {position:fixed; inset:0; margin:0; width:100vw; height:100vh; max-width:none; max-height:none; background:rgb(200 20 20); border:0}</style></head>",
    )
    context = browser.new_context(viewport={"width": 1440, "height": 900})
    page = context.new_page()
    watched(page)
    with hold_routes(page):
        held, release = _hold_startup(page, "state")
        page.goto(serve(source), wait_until="commit")
        holding(page, held, 1, "the initial state read")
        page.locator("#open").wait_for(state="visible")
        page.locator("#open").click()
        expect(page.locator("#early")).to_be_visible()
        release()
        held.clear()
    wait_until_ready(page)
    assert page.evaluate("""async () => {
      const {stackLevel} = await window.__lfCheckApi();
      const surface = document.querySelector('#early');
      const panel = document.querySelector('.lf-floating-panel');
      const rect = panel.getBoundingClientRect();
      return stackLevel(surface) > stackLevel(panel) && surface.contains(
        document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    }""")
    # Its authored control stays reachable after runtime activation.
    page.get_by_role("button", name="Close surface").click()
    expect(page.locator("#early")).not_to_be_visible()
    expect(page.locator(PANEL)).to_be_visible()


def test_a_sample_starts_without_its_host_s_saved_chrome(browser, serve):
    """The reader's chrome preference, the panel folded to the leaf, is saved for every
    page on the origin, but an isolated sample's child page starts without inheriting
    it: the child's panel stands at its row while its host's stays folded."""
    content = (
        '<lf-sample id="practice" label="Practice">'
        '<template id="practice-source" data-sample>'
        "<h1>Practice</h1><p>A sentence to practise on.</p>"
        "</template></lf-sample>"
    )
    url = serve(leaf_page("Folded host", content))
    context = browser.new_context(viewport={"width": 1600, "height": 900})
    priming = open_page(browser, url, context=context)
    priming.locator("body").focus()
    priming.keyboard.press(".")
    expect(priming.locator(PANEL)).to_have_attribute("data-lf-rest", "mark")
    priming.close()

    host = context.new_page()
    host.goto(url, wait_until="load")
    wait_until_ready(host.locator("#practice iframe").element_handle().content_frame())
    expect(host.locator(PANEL)).to_have_attribute("data-lf-rest", "mark")
    child = host.frame_locator("#practice iframe")
    expect(child.locator(PANEL)).to_have_attribute("data-lf-rest", "row")


def test_the_panel_s_rest_follows_another_tab_s_choice(browser, serve):
    """The panel's rest is the reader's chrome preference for every page on the
    origin, so folding the panel to the leaf in one tab folds it in another tab already
    open, which the browser tells of the write, and unfolding it there unfolds it in
    the first tab again."""
    url = serve(leaf_page("Two tabs", "<h1>Two tabs</h1><p>Body.</p>", layout="column"))
    context = browser.new_context(viewport={"width": 1200, "height": 900})
    here = open_page(browser, url, context=context)
    there = open_page(browser, url, context=context)
    expect(there.locator(PANEL)).to_have_attribute("data-lf-rest", "row")
    here.locator("body").focus()
    here.keyboard.press(".")
    expect(here.locator(PANEL)).to_have_attribute("data-lf-rest", "mark")
    expect(there.locator(PANEL)).to_have_attribute("data-lf-rest", "mark")
    there.locator("body").focus()
    there.keyboard.press(".")
    expect(there.locator(PANEL)).to_have_attribute("data-lf-rest", "row")
    expect(here.locator(PANEL)).to_have_attribute("data-lf-rest", "row")


def test_column_starts_as_row_while_other_layouts_start_folded_until_chosen(
    browser, serve
):
    """With no saved chrome preference, only a reading-column page (`layout-column`,
    without `layout-workspace`) starts as the row; workspaces, mixed column+workspace
    view pages, and custom-layout pages (no Layout class) start folded to the leaf so
    the panel clears panes and custom arrangements. A saved preference still wins on
    any layout."""
    workspace_url = serve(
        leaf_page(
            "Workspace arrival", "<h1>Workspace</h1><p>Body.</p>", layout="workspace"
        )
    )
    workspace_page = open_page(browser, workspace_url)
    expect(workspace_page.locator("html")).to_have_attribute(
        "data-lf-layout", "workspace"
    )
    expect(workspace_page.locator(PANEL)).to_have_attribute("data-lf-rest", "mark")
    # Unfolding saves `row`, which persists across reloads on the workspace.
    workspace_page.locator("body").focus()
    workspace_page.keyboard.press(".")
    expect(workspace_page.locator(PANEL)).to_have_attribute("data-lf-rest", "row")
    workspace_page.reload(wait_until="load")
    wait_until_ready(workspace_page)
    expect(workspace_page.locator(PANEL)).to_have_attribute("data-lf-rest", "row")
    workspace_page.close()

    mixed_url = serve(
        leaf_page(
            "Mixed views arrival",
            """<header><h1>Mixed</h1></header>
            <lf-tabs id="views">
              <lf-tab id="doc" label="Doc">
                <article class="layout-column"><p>Column view.</p></article>
              </lf-tab>
              <lf-tab id="app" label="App">
                <div class="layout-workspace"><p>Workspace view.</p></div>
              </lf-tab>
            </lf-tabs>""",
            layout=None,
        )
    )
    mixed_page = open_page(browser, mixed_url)
    expect(mixed_page.locator("html")).to_have_attribute(
        "data-lf-layout", "column workspace"
    )
    expect(mixed_page.locator(PANEL)).to_have_attribute("data-lf-rest", "mark")
    mixed_page.close()

    custom_url = serve(
        leaf_page("Custom arrival", "<h1>Custom</h1><p>Body.</p>", layout=None)
    )
    custom_page = open_page(browser, custom_url)
    assert custom_page.locator("html").get_attribute("data-lf-layout") is None
    expect(custom_page.locator(PANEL)).to_have_attribute("data-lf-rest", "mark")
    custom_page.close()

    document_url = serve(
        leaf_page("Document arrival", "<h1>Document</h1><p>Body.</p>", layout="column")
    )
    document_page = open_page(browser, document_url)
    expect(document_page.locator("html")).to_have_attribute("data-lf-layout", "column")
    expect(document_page.locator(PANEL)).to_have_attribute("data-lf-rest", "row")


def test_a_projected_external_link_wears_the_mark_its_href_earns(browser, serve):
    """A data renderer runs after the initial page dressing, and a link it draws wears
    the mark after a link that leaves the page while its href leaves it, as the page's
    own links do. The target and rel the renderer wrote stand as written."""
    url = data_projection_page(serve)
    # The page's own module for the family, which takes the package's place.
    module = serve.page_dir / "page" / "widgets" / "lf-feed.js"
    module.parent.mkdir(parents=True, exist_ok=True)
    module.write_text("""
import { Html, Schema } from '/vendor/effect-ui.js';
import { datumMarks, defineWidget, widgetProps, drawRoot } from '/runtime/effect-widget.js';

const FeedLinks = Html.component({
  name: 'FeedLinks',
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(Schema.Any),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const raw = h.props.value?.value ?? null;
    const list = Array.isArray(raw) ? raw : [];
    return drawRoot(h, (root) => root.children(h.div
      .style({ display: 'contents' })
      .children(
        list.map(({ key, value }) =>
          h.p
            .key(key)
            .attrs(datumMarks(key, h.props.value?.origin ?? null, { label: key }))
            .children(
              h.a
                .attr('href', value === 'Ready' ? 'https://example.com/status' : '#title')
                .attr('target', '_self')
                .attr('rel', 'author')
                .children(value),
              h.button
                .attr('type', 'button')
                .attr('data-lf-offer', '')
                .attr('data-lf-part', 'inspect')
                .children('Inspect'),
            ),
        ),
      )));
  },
});

export default defineWidget('lf-feed', FeedLinks);
""")
    stamp_page(
        serve.page_dir,
        (serve.page_dir / "index.html").read_text(),
        "capture the projected-link renderer",
    )

    page = open_page(browser, live_url(url))
    links = page.locator('#deployments a[href="https://example.com/status"]')
    expect(links).to_have_count(2)
    expect(links.first).to_have_attribute("data-lf-external", "")
    expect(links.first).to_have_attribute("target", "_self")
    expect(links.first).to_have_attribute("rel", "author")
    api = page.locator('[data-lf-datum="api"] a')

    page_data_model.cmd_data_set(
        serve.page_dir,
        "deployments",
        [
            {"key": "api", "value": "Running"},
            {"key": "worker", "value": "Ready"},
        ],
    )
    expect(api).to_have_attribute("href", "#title")
    expect(api).not_to_have_attribute("data-lf-external", "")
    api.evaluate("link => { link.href = 'https://example.com/again'; }")
    expect(api).to_have_attribute("data-lf-external", "")
    expect(api).to_have_attribute("target", "_self")
    page.evaluate("""() => {
      const imgLink = document.createElement('a');
      imgLink.id = 'dyn-img-external';
      imgLink.href = 'https://example.com/logo';
      imgLink.innerHTML = '<img alt="Logo" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7">';
      const iconText = document.createElement('a');
      iconText.id = 'dyn-icon-label';
      iconText.href = 'https://example.com/docs';
      iconText.innerHTML = '<svg width="12" height="12"></svg> Docs';
      document.querySelector('#deployments').append(imgLink, iconText);
    }""")
    expect(page.locator("#dyn-icon-label")).to_have_attribute("data-lf-external", "")
    expect(page.locator("#dyn-img-external")).not_to_have_attribute(
        "data-lf-external", ""
    )


@pytest.mark.parametrize("initial_motion", ["no-preference", "reduce"])
def test_reduced_motion_reaches_declared_shadow_stages(
    browser, serve, tmp_path, initial_motion
):
    """Package CSS has the same motion guard in the document and a declared tree.

    The ordinary-motion control proves the package's animation and transition really
    run. Both a preference held at navigation and one changed in the live document
    must finish the animation once and make the next state change immediate.
    """
    entry = {
        "description": "A package motion control.",
        "attributes": {
            "properties": {},
            "required": ["id"],
        },
        "content": "empty",
    }
    registry = {
        tag: {
            **entry,
            **(
                {
                    "shadow": True,
                }
                if tree == "shadow"
                else {}
            ),
            "example": f'<{tag} id="{tree}-example"></{tag}>',
        }
        for tree, tag in (("light", "lf-motion-light"), ("shadow", "lf-motion-shadow"))
    }
    package = tmp_path / ".leaf"
    package.mkdir()
    # The sheet reaches both trees and names each widget it styles: by tag in the
    # document, by its host in the shadow tree.
    (package / "widget-shadow.css").write_text("""
lf-motion-light .pulse, :host(lf-motion-shadow) .pulse {
  animation: package-pulse 30s linear infinite;
}
lf-motion-light .pulse::before, :host(lf-motion-shadow) .pulse::before {
  content: 'Activity'; animation: package-pulse 30s linear infinite;
}
@keyframes package-pulse { from { opacity: .25; } to { opacity: 1; } }
lf-motion-light button, :host(lf-motion-shadow) button {
  transition: background-color 30s linear; background-color: rgb(10, 20, 30);
}
lf-motion-light button.chosen, :host(lf-motion-shadow) button.chosen {
  background-color: rgb(40, 50, 60);
}
""")
    modules = {}
    for tag, declaration in registry.items():
        stage = (
            "shadowStage(host, nodes)"
            if declaration.get("shadow")
            else "node.replaceChildren(...nodes)"
        )
        modules[f"{tag}.js"] = f"""
import {{ Component, Effect, Html, Mount, Schema }} from '/vendor/effect-ui.js';
import {{ defineWidget, drawRoot, widgetProps }} from '/runtime/effect-widget.js';
import {{ shadowStage }} from '/runtime/widget-api.js';

const MountMotion = Mount.make(
  'test/MotionMount:{tag}',
  {{ args: {{}} }},
  (node) =>
    Effect.sync(() => {{
      const host = node.closest('{tag}');
      if (!host) return Component.noop;
      const pulse = document.createElement('span'); pulse.className = 'pulse';
      pulse.textContent = 'Working';
      pulse.ends = [];
      pulse.addEventListener('animationend', event => pulse.ends.push(event.pseudoElement));
      const button = document.createElement('button'); button.textContent = 'Choose';
      button.onclick = () => button.classList.toggle('chosen');
      const nodes = [pulse, button];
      {stage};
      return Component.noop;
    }}),
);

const MotionWidget = Html.component({{
  name: 'MotionWidget',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}}).make({{
  init: () => null,
  update: {{}},
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(h.div.style({{ display: 'contents' }}).onMount(MountMotion({{}}))),
    ),
}});

export default defineWidget('{tag}', MotionWidget);
"""
    url = serve(
        leaf_page(
            "Package motion",
            '<h1>Package motion</h1><lf-motion-light id="light"></lf-motion-light>'
            '<lf-motion-shadow id="shadow"></lf-motion-shadow>',
        ),
        layer_registry=registry,
        layer_widgets=modules,
    )
    page = open_page(
        browser, url, context=browser.new_context(reduced_motion=initial_motion)
    )
    if initial_motion == "no-preference":
        for tree in ("light", "shadow"):
            pulse = page.locator(f"#{tree} .pulse")
            expect(pulse).to_have_css("animation-iteration-count", "infinite")
            assert (
                pulse.evaluate("node => node.getAnimations({subtree: true}).length")
                == 2
            )
            button = page.locator(f"#{tree} button")
            expect(button).to_have_css("transition-duration", "30s")
            button.click()
            assert button.evaluate("node => node.getAnimations().length") == 1
            button.click()
        page.emulate_media(reduced_motion="reduce")
    for tree in ("light", "shadow"):
        pulse = page.locator(f"#{tree} .pulse")
        button = page.locator(f"#{tree} button")
        button.click()
        reading = button.evaluate("""node => ({
            transition: getComputedStyle(node).transitionProperty,
            colour: getComputedStyle(node).backgroundColor,
            animations: node.getAnimations().length,
        })""")
        assert reading == {
            "transition": "none",
            "colour": "rgb(40, 50, 60)",
            "animations": 0,
        }
        expect(pulse).to_have_css("animation-iteration-count", "1")
        page.wait_for_function(
            "tree => { const host = document.getElementById(tree); "
            "return (host.shadowRoot ?? host).querySelector('.pulse').ends.length === 2; }",
            arg=tree,
        )
        assert pulse.evaluate("node => node.getAnimations({subtree: true}).length") == 0
    page.emulate_media(reduced_motion="no-preference")
    for tree in ("light", "shadow"):
        pulse = page.locator(f"#{tree} .pulse")
        expect(pulse).to_have_css("animation-iteration-count", "infinite")
        assert pulse.evaluate("node => node.getAnimations({subtree: true}).length") == 2
        expect(page.locator(f"#{tree} button")).to_have_css(
            "transition-duration", "30s"
        )


def test_settled_and_shadow_links_wear_the_pages_external_mark(browser, serve):
    """The widget lifecycle has two presentation boundaries outside authored light DOM:
    async work finishes after the first dress, and declared shadow words live beyond it."""
    entry = {
        "description": "A project-supplied link.",
        "attributes": {
            "properties": {},
            "required": ["id"],
        },
        "content": "empty",
    }
    settled = {
        **entry,
        "example": '<lf-settled-link id="settled"></lf-settled-link>',
    }
    shadow = {
        **entry,
        "shadow": True,
        "example": '<lf-shadow-link id="shadow"></lf-shadow-link>',
    }
    authored = leaf_page(
        "late links",
        """
<h1>Late links</h1>
<lf-settled-link id="settled"></lf-settled-link>
<lf-shadow-link id="shadow"></lf-shadow-link>
""",
    )
    url = live_url(
        serve(
            authored,
            layer_registry={"lf-settled-link": settled, "lf-shadow-link": shadow},
            layer_widgets={
                "lf-settled-link.js": """
import { Component, Effect, Html, Mount, Schema } from '/vendor/effect-ui.js';
import { defineWidget, widgetProps, drawRoot } from '/runtime/effect-widget.js';
import { PendingTaskEvent } from '/runtime/lib/pending-task.js';

const MountSettled = Mount.make(
  'test/SettledLink',
  { args: {} },
  (node) =>
    Effect.sync(() => {
      const host = node.closest('lf-settled-link');
      if (!host) return Component.noop;
      host.dispatchEvent(new PendingTaskEvent(new Promise(resolve => setTimeout(() => {
        const link = document.createElement('a');
        link.id = 'settled-link';
        link.href = 'https://example.com/settled';
        link.textContent = 'settled destination';
        node.replaceChildren(link);
        resolve();
      }, 25))));
      return Component.noop;
    }),
);

const SettledLink = Html.component({
  name: 'SettledLink',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => drawRoot(h, (root) => root.children(h.div.style({ display: 'contents' }).onMount(MountSettled({})))),
});

export default defineWidget('lf-settled-link', SettledLink);
""",
                "lf-shadow-link.js": """
import { Component, Effect, Html, Mount, Schema } from '/vendor/effect-ui.js';
import { defineWidget, widgetProps, drawRoot } from '/runtime/effect-widget.js';
import { shadowStage } from '/runtime/widget-api.js';

const MountShadowLink = Mount.make(
  'test/ShadowLink',
  { args: {} },
  (node) =>
    Effect.sync(() => {
      const host = node.closest('lf-shadow-link');
      if (!host) return Component.noop;
      const button = document.createElement('button');
      button.textContent = 'Show shadow link';
      button.onclick = () => {
        const link = document.createElement('a');
        link.id = 'shadow-link';
        link.href = 'https://example.com/shadow';
        link.textContent = 'shadow destination';
        host.shadowRoot.append(link);
      };
      shadowStage(host, [button]);
      return Component.noop;
    }),
);

const ShadowLink = Html.component({
  name: 'ShadowLink',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => drawRoot(h, (root) => root.children(h.div.onMount(MountShadowLink({})))),
});

export default defineWidget('lf-shadow-link', ShadowLink);
""",
            },
        )
    )

    page = open_page(browser, url)
    settled_link = page.locator("#settled-link")
    page.get_by_role("button", name="Show shadow link").click()
    shadow_link = page.locator("#shadow-link")
    for link, name in (
        (settled_link, "settled destination"),
        (shadow_link, "shadow destination"),
    ):
        expect(link).to_have_accessible_name(name)
        expect(link).to_have_attribute("data-lf-external", "")
    # The mark reaches the shadow stage, where it is drawn the em wide its gap and icon
    # take, and at every width that holds the link's last word and the mark, it stays
    # on that word's line.
    assert shadow_link.evaluate(
        """link => {
          const host = link.getRootNode().host;
          const text = link.firstChild;
          const last = document.createRange();
          last.setStart(text, text.length - 1);
          last.setEnd(text, text.length);
          host.style.display = 'block';
          const apart = [];
          for (let width = 120; width <= 300; width++) {
            host.style.width = `${width}px`;
            const word = last.getBoundingClientRect();
            const mark = [...link.getClientRects()].at(-1);
            if (Math.abs(mark.top - word.top) > word.height / 2) apart.push(width);
          }
          const em = parseFloat(getComputedStyle(link).fontSize);
          const width = [...link.getClientRects()].at(-1).right - last.getBoundingClientRect().right;
          const drawn = getComputedStyle(link, '::after').maskImage !== 'none';
          return {drawn, em: Math.round(width / em * 10) / 10, apart};
        }"""
    ) == {"drawn": True, "em": 1.0, "apart": []}

    stamp_page(serve.page_dir, authored.replace("Late links", "Later links"), "later")
    wait_for_revision(page, 2)
    expect(page.locator("#settled-link")).to_have_attribute("data-lf-external", "")
    expect(page.locator("#settled-link")).to_have_accessible_name("settled destination")


def test_reading_regions_read_scroll_behavior_from_the_stylesheet_and_announce_a_shift(
    browser, serve
):
    """A pane's body is a region from the draw that holds it, named after the pane. It
    is bounded exactly when the stylesheet makes its body scroll, a flowing region is
    carried by the one containing it, and a scroller change is announced once the new
    geometry exists. Nothing is told the scroll behavior: a class stands in for the
    container query that decides it on a page. A box a package holds
    (`asReadingRegion`) is named after the nearest element with an id, one in a shadow
    tree included, and a name its host already gives, or a box in a message, takes an
    id of this document alone."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Reading regions",
                '<lf-pane id="outer-host" label="Outer">'
                '<header><button id="pane-heading">Pane heading</button></header>'
                '<div id="outer-body"><lf-pane id="preview-host" label="Preview">'
                '<div id="preview-body">'
                + "<p>Preview body</p>" * 20
                + "</div></lf-pane>"
                + "<p>Outer body</p>" * 20
                + "</div></lf-pane>",
                head="<style>"
                ".held #outer-body { height: 280px; overflow: auto; }"
                ".held #preview-body { height: 120px; overflow: auto; }"
                ".held.preview-flows #preview-body { height: auto; overflow: visible; }"
                "</style>",
            )
        ),
    )
    readings = page.evaluate(
        """async () => {
          const leaf = await Promise.all([window.__lfWidgetApi(),window.__lfCheckApi()]).then(parts=>Object.assign({},...parts));
          const [{Effect, Mount}, {ReadingRegion}] = await Promise.all([
            import('/vendor/effect-ui.js'), import('/runtime/readings/reading-regions.js')]);
          // A box a package holds as a region, as `asReadingRegion` marks and mounts it.
          const hold = (box, name, bound) => {
            box.setAttribute('data-lf-scroll', name);
            Effect.runFork(Mount.run(ReadingRegion, {
              node: box, args: {name, ...(bound === undefined ? {} : {bound})},
              send: () => Effect.void,
            }).pipe(Effect.scoped));
          };
          const frames = () => new Promise(resolve =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const main = document.querySelector('main');
          const outer = document.querySelector('#outer-host');
          const outerBody = outer.querySelector('#outer-body');
          const previewHost = outer.querySelector('#preview-host');
          const previewBody = outer.querySelector('#preview-body');

          const scrollerName = (scroller) =>
            scroller === document.scrollingElement ? 'document' : scroller.id;
          const shifts = [];
          let shifted = () => {};
          const unwatch = leaf.watchReadingRegionTransitions((event) => {
            if (event.phase !== 'shift') return;
            shifts.push(event.shifted.map(({region, from, to}) =>
              [region.id, scrollerName(from), scrollerName(to)]).sort());
            shifted();
          });
          const nextShift = () => new Promise(resolve => { shifted = resolve; });
          const outerId = leaf.readingRegionFor(outerBody).id;
          const previewId = leaf.readingRegionFor(previewBody).id;
          const flow = {
            outer: scrollerName(leaf.effectiveScroller(outerId)),
            preview: scrollerName(leaf.effectiveScroller(previewId)),
            scroll_behavior: leaf.regionScrollBehavior(previewId),
          };

          // Each change waits out the frame its shift was announced in, so the next
          // resize is not one the observer's own delivery is still settling.
          let shift = nextShift();
          outer.classList.add('held');
          await shift;
          await frames();
          const held = {
            outer: scrollerName(leaf.effectiveScroller(outerId)),
            preview: scrollerName(leaf.effectiveScroller(previewId)),
            scroll_behavior: leaf.regionScrollBehavior(previewId),
            focusRegion: leaf.readingRegionFor(outer.querySelector('#pane-heading')).id,
          };

          shift = nextShift();
          outer.classList.add('preview-flows');
          await shift;
          await frames();
          const previewFlows = {
            preview: scrollerName(leaf.effectiveScroller(previewId)),
            scroll_behavior: leaf.regionScrollBehavior(previewId),
          };

          previewHost.hidden = true;
          const { shownRegionBounds } = await window.__lfCheckApi();
          const hiddenBounds = shownRegionBounds(previewId);
          previewHost.hidden = false;

          const idOf = (box) => leaf.readingRegions().find(({body}) => body === box)?.id;
          // A second box its host names alike is a region too, under an id of this
          // document alone: the first keeps the name.
          const twin = document.createElement('div');
          outer.querySelector('header').append(twin);
          hold(twin, 'body');
          const twinId = idOf(twin);
          const kept = leaf.readingRegion(outerId).body === outerBody;
          twin.remove();

          // A region is named after the nearest element with an id, one in a shadow
          // tree included, and a region in a message by this document alone, where a
          // box that is bounded too holds two regions.
          const staged = document.createElement('section');
          staged.id = 'stage-host';
          const message = document.createElement('div');
          message.className = 'lf-msg-body';
          message.innerHTML = '<section id="in-message" data-lf-bound></section>';
          main.append(staged, message);
          hold(message.firstElementChild, 'list', '');
          // A widget's shadow tree is a stage Leaf hears, as `shadowStage` builds it.
          leaf.shadowStage(staged, ['first', 'second'].map((id) => {
            const holder = document.createElement('div');
            holder.id = id;
            holder.innerHTML = '<div></div>';
            return holder;
          }));
          const stagedIds = [...staged.shadowRoot.querySelectorAll('[id] > div')].map(
            (box) => (hold(box, 'list'), idOf(box)));
          const messageId = idOf(message.firstElementChild);
          await frames();
          const messageRegions = leaf.readingRegions()
            .filter(({body}) => body === message.firstElementChild).length;
          staged.remove();
          message.remove();

          // A second composition change supersedes an unfinished first: both announce
          // their start, and only the newer one reports where it ended.
          const phases = [];
          const unwatchPhases = leaf.watchReadingRegionTransitions((event) => {
            if (event.phase !== 'shift') phases.push([event.phase, !!event.retained]);
          });
          let release;
          const first = leaf.preserveReadingRegions(
            outer, () => new Promise(resolve => { release = resolve; }));
          const second = leaf.preserveReadingRegions(outer, async () => {});
          await second;
          release();
          await first;

          unwatchPhases();
          unwatch();
          return {outerId, previewId, flow, held, previewFlows, shifts, hiddenBounds,
                  kept, twinId, stagedIds, messageId, messageRegions, phases};
        }"""
    )
    outer, preview = "lf-region:outer-host:body", "lf-region:preview-host:body"
    assert (readings["outerId"], readings["previewId"]) == (outer, preview)
    assert readings["flow"] == {
        "outer": "document",
        "preview": "document",
        "scroll_behavior": "flow",
    }
    assert readings["held"] == {
        "outer": "outer-body",
        "preview": "preview-body",
        "scroll_behavior": "bounded",
        "focusRegion": outer,
    }
    assert readings["previewFlows"] == {
        "preview": "outer-body",
        "scroll_behavior": "flow",
    }
    assert readings["shifts"] == [
        [
            [outer, "document", "outer-body"],
            [preview, "document", "preview-body"],
        ],
        [[preview, "preview-body", "outer-body"]],
    ]
    assert readings["hiddenBounds"] is None
    assert readings["kept"] is True
    this_document = r"lf-region:[\d.]+:\d+"
    assert re.fullmatch(this_document, readings["twinId"]), readings
    assert readings["stagedIds"] == ["lf-region:first:list", "lf-region:second:list"]
    assert re.fullmatch(this_document, readings["messageId"]), readings
    assert readings["messageRegions"] == 2
    assert readings["phases"] == [
        ["before", False],
        ["before", True],
        ["after", False],
    ]


def test_a_pane_registers_the_body_it_holds_across_moves_and_revisions(browser, serve):
    """A pane's region is its one body element, named after the pane: a body a
    revision puts in its place takes the same id, leaving the document retires it, and
    returning restores it with the user's draft untouched, since no wrapper is built
    around what the author wrote."""

    def source(body):
        return leaf_page(
            "a pane that moves",
            '<h1>Moving pane</h1><lf-pane id="moving-pane" label="Moving pane">'
            f'<header>Heading</header><div id="{body}"><input value="Authored"></div>'
            "</lf-pane>",
        )

    page = open_page(browser, live_url(serve(source("first-body"))))
    region = """async () => (await window.__lfCheckApi())
      .readingRegion('lf-region:moving-pane:body')?.body.id"""
    first = page.evaluate(region)
    stamp_page(serve.page_dir, source("second-body"), "replace the pane's body")
    wait_for_revision(page, 2)
    replaced = page.evaluate(region)
    result = page.evaluate(
        """async () => {
          const leaf = await Promise.all([window.__lfWidgetApi(),window.__lfCheckApi()]).then(parts=>Object.assign({},...parts));
          const main = document.querySelector('main');
          const pane = document.querySelector('#moving-pane');
          const authored = [...pane.childNodes];
          pane.querySelector('input').value = 'User draft';
          // The move puts the pane back where it stood, which the write watch would
          // read as a write that changes nothing.
          return window.lfUnwatched(() => {
            pane.remove();
            const retired =
              leaf.readingRegion('lf-region:moving-pane:body') === undefined;
            main.append(pane);
            const restored = leaf.readingRegion('lf-region:moving-pane:body')?.body.id;
            return {retired, restored, value: pane.querySelector('input').value,
                    label: pane.getAttribute('aria-label'),
                    unwrapped: authored[0] === pane.firstChild};
          });
        }"""
    )
    assert (first, replaced) == ("first-body", "second-body")
    assert result == {
        "retired": True,
        "restored": "second-body",
        "value": "User draft",
        "label": "Moving pane",
        "unwrapped": True,
    }


def test_a_revision_that_ends_a_sections_region_keeps_its_typed_words(browser, serve):
    """A workspace's section scrolls a reading region of its own, and a revision that
    makes the page a column ends it. The section keeps the words typed in its
    declarative shadow root: the region comes and goes beside the section's own work,
    which goes on."""

    def source(layout):
        return leaf_page(
            "Shadow words",
            '<section id="notes"><template shadowrootmode="open">'
            '<input aria-label="Notes"></template><p>Notes</p></section>'
            '<section id="other"><p>Other</p></section>',
            layout=layout,
        )

    page = open_page(browser, live_url(serve(source("workspace"))))
    region = """async () => (await window.__lfCheckApi())
      .readingRegion('lf-region:notes:layout')?.body.id ?? null"""
    assert page.evaluate(region) == "notes"
    page.get_by_role("textbox", name="Notes").fill("Typed words")
    stamp_page(serve.page_dir, source("column"), "make the page a column")
    wait_for_revision(page, 2)
    assert page.evaluate(region) is None
    expect(page.get_by_role("textbox", name="Notes")).to_have_value("Typed words")


def test_a_widget_follows_the_region_a_revision_gives_or_takes_from_it(browser, serve):
    """A widget a revision moves into a workspace's body becomes that body's reading
    region as it stands, with no reload, and moving it out again ends the region and
    takes its `layout` mark off it."""

    def source(layout):
        return leaf_page(
            "Moving widget",
            '<lf-code id="snippet"><pre><code>print("kept")</code></pre></lf-code>'
            '<section id="other"><p>Other</p></section>',
            layout=layout,
        )

    page = open_page(browser, live_url(serve(source("column"))))
    reading = """async () => ({
      region: (await window.__lfCheckApi())
        .readingRegion('lf-region:snippet:layout')?.body.id ?? null,
      layout: document.getElementById('snippet').getAttribute('data-lf-scroll') === 'layout',
    })"""
    assert page.evaluate(reading) == {"region": None, "layout": False}
    stamp_page(serve.page_dir, source("workspace"), "make the page a workspace")
    wait_for_revision(page, 2)
    assert page.evaluate(reading) == {"region": "snippet", "layout": True}
    stamp_page(serve.page_dir, source("column"), "make the page a column again")
    wait_for_revision(page, 3)
    assert page.evaluate(reading) == {"region": None, "layout": False}


def test_a_scroller_a_revision_adds_renames_or_removes_marks_its_edges(browser, serve):
    """A box that scrolls sideways marks each edge it holds more beyond: a box a widget
    draws, with a region's name or without one, and a box the page writes `lf-scroll`
    on. A revision that adds one marks it as it stands, one that names or unnames a
    widget's box keeps its marks, and one that takes the page's class away takes them
    with it."""
    wide = '<span style="display:inline-block;width:900px">Wide</span>'
    view = """(h) => h.props.attrs?.mode
    ? h.div.attr('id', 'box')
        .attr('style', 'width:200px;overflow-x:auto;white-space:nowrap')
        .pipe(asReadingRegion({name: h.props.attrs.mode === 'named' ? 'reader' : ''}))
        .children(h.span.attr('style', 'display:inline-block;width:900px')
          .children('Wide'))
    : h.p.children('No box')"""

    def source(mode, authored):
        probe = f' mode="{mode}"' if mode else ""
        cls = ' class="lf-scroll"' if authored else ""
        return leaf_page(
            "Scrollers",
            f'<lf-reach-probe id="probe"{probe}></lf-reach-probe>'
            f'<div id="authored"{cls} style="width:200px;white-space:nowrap">{wide}</div>',
        )

    module = f"""import {{Html, Schema}} from '/vendor/effect-ui.js';
import {{defineWidget, drawRoot, widgetProps, asReadingRegion}} from '/runtime/effect-widget.js';
export default defineWidget('lf-reach-probe', Html.component({{
  name: 'ReachProbe', props: Schema.Struct(widgetProps), model: Schema.Null,
  message: Schema.Never,
}}).make({{init: () => null, update: {{}},
  view: (h, model) => drawRoot(h, (root) => root.children(({view})(h, model)))}}));"""
    entry = {
        "description": "A scroller the test draws.",
        "attributes": {
            "properties": {"mode": {"enum": ["named", "unnamed"]}},
            "required": ["id"],
        },
        "content": "empty",
    }
    page = open_page(
        browser,
        live_url(
            serve(
                source(None, False),
                layer_widgets={"lf-reach-probe.js": module},
                layer_registry={"lf-reach-probe": entry},
            )
        ),
    )
    box, authored = page.locator("#box"), page.locator("#authored")
    region = """async () => (await window.__lfCheckApi()).readingRegions()
      .find(({body}) => body.id === 'box')?.id ?? null"""
    expect(box).to_have_count(0)
    expect(authored).not_to_have_attribute("data-lf-scrolls", re.compile(".*"))

    stamp_page(serve.page_dir, source("unnamed", True), "add both scrollers")
    wait_for_revision(page, 2)
    for scroller in (box, authored):
        expect(scroller).to_have_attribute("data-lf-scrolls", re.compile(".*"))
        expect(scroller).to_have_attribute("data-lf-more-after", "")
    box.evaluate("el => { el.scrollLeft = el.scrollWidth; }")
    expect(box).to_have_attribute("data-lf-more-before", "")
    expect(box).not_to_have_attribute("data-lf-more-after", "")

    stamp_page(serve.page_dir, source("named", False), "name one, unmark the other")
    wait_for_revision(page, 3)
    assert page.evaluate(region) == "lf-region:box:reader"
    expect(box).to_have_attribute("data-lf-more-before", "")
    expect(authored).not_to_have_attribute("data-lf-scrolls", re.compile(".*"))
    expect(authored).not_to_have_attribute("data-lf-more-after", "")

    stamp_page(serve.page_dir, source("unnamed", False), "unname the widget's box")
    wait_for_revision(page, 4)
    assert page.evaluate(region) is None
    box.evaluate("el => { el.scrollLeft = 0; }")
    expect(box).to_have_attribute("data-lf-more-after", "")
    expect(box).not_to_have_attribute("data-lf-more-before", "")


def test_a_box_marked_a_scroller_inside_another_marks_its_edges(browser, serve):
    """A box inside another scroller that a revision, or the page's own script, marks
    `lf-scroll` scrolls what it holds sideways, and marks the edge it holds more beyond
    and starts its own sticky-header slot, though the scroller around it already
    watches its size."""

    def source(marked):
        cls = ' class="lf-scroll"' if marked else ""
        wide = '<span style="display:inline-block;width:320px">Wide</span>'
        return leaf_page(
            "Nested scrollers",
            '<div id="outer" class="lf-scroll" style="width:400px;white-space:nowrap">'
            f'<div id="revised"{cls} style="width:140px">{wide}</div>'
            f'<div id="scripted" style="width:140px">{wide}</div>'
            '<span style="display:inline-block;width:900px">Outer</span></div>',
        )

    page = open_page(browser, live_url(serve(source(False))))
    outer = page.locator("#outer")
    expect(outer).to_have_attribute("data-lf-more-after", "")
    stamp_page(serve.page_dir, source(True), "mark the inner box a scroller")
    wait_for_revision(page, 2)
    page.evaluate(
        "() => document.getElementById('scripted').classList.add('lf-scroll')"
    )
    for inner in ("#revised", "#scripted"):
        box = page.locator(inner)
        expect(box).to_have_attribute("data-lf-more-after", "")
        expect(box).to_have_attribute("data-lf-scrolls", re.compile(".*"))


def test_a_block_a_revision_stops_scrolling_loses_its_edge_and_slot(browser, serve):
    """A `pre` a revision takes `lf-scroll` off and clips stops scrolling, so it no
    longer fades an edge or starts its own sticky-header slot."""

    def source(scrolls):
        attrs = (
            ' class="lf-scroll" style="width:200px;white-space:pre"'
            if scrolls
            else ' style="width:200px;white-space:pre;overflow:clip"'
        )
        return leaf_page(
            "A block that stops scrolling",
            f'<pre id="code"{attrs}>{"a long line of code " * 20}</pre>',
        )

    page = open_page(browser, live_url(serve(source(True))))
    code = page.locator("#code")
    expect(code).to_have_attribute("data-lf-more-after", "")
    expect(code).to_have_attribute("data-lf-scrolls", re.compile(".*"))
    stamp_page(serve.page_dir, source(False), "clip the block")
    wait_for_revision(page, 2)
    expect(code).not_to_have_attribute("data-lf-more-after", "")
    expect(code).not_to_have_attribute("data-lf-scrolls", re.compile(".*"))
    assert code.evaluate("el => getComputedStyle(el).maskImage") == "none"


def test_a_bounded_box_marked_a_scroller_keeps_its_edges_once_unbounded(browser, serve):
    """A bounded box that one revision marks `lf-scroll` and the next unbounds still
    scrolls sideways by its class, and fades each edge it holds more beyond as the
    reader scrolls it."""

    def source(bound, marked):
        attrs = (' data-bound="start"' if bound else "") + (
            ' class="lf-scroll"' if marked else ""
        )
        return leaf_page(
            "Bounded, then marked",
            f'<div id="box"{attrs} style="width:200px;white-space:nowrap">'
            '<span style="display:inline-block;width:380px">Wide</span></div>',
        )

    page = open_page(browser, live_url(serve(source(True, False))))
    stamp_page(serve.page_dir, source(True, True), "mark the bounded box")
    wait_for_revision(page, 2)
    stamp_page(serve.page_dir, source(False, True), "unbound it")
    wait_for_revision(page, 3)
    box = page.locator("#box")
    expect(box).not_to_have_attribute("data-lf-bound", re.compile(".*"))
    expect(box).to_have_attribute("data-lf-scrolls", re.compile(".*"))
    for left, before, after in [(0, False, True), (60, True, True), (180, True, False)]:
        box.evaluate("(el, left) => { el.scrollLeft = left; }", left)
        for mark, shown in (
            ("data-lf-more-before", before),
            ("data-lf-more-after", after),
        ):
            if shown:
                expect(box).to_have_attribute(mark, "")
            else:
                expect(box).not_to_have_attribute(mark, "")


def test_a_bound_s_inner_box_scrolls_with_its_edges_and_slot(browser, serve):
    """A widget hands its bound to an inner box with `data-lf-bound-box` alone, and that
    box, which scrolls the bound, fades the edge it holds more beyond and starts its own
    sticky-header slot."""
    view = """(h) => h.section.pipe(asReadingRegion({name: '', bound: 'start'})).children(
    h.p.children('Toggle'),
    h.div.attr('id', 'inner').attr('data-lf-bound-box', '')
      .attr('style', 'width:140px;white-space:nowrap')
      .children(h.span.attr('style', 'display:inline-block;width:320px')
        .children('Wide')))"""
    page = open_page(browser, widget_page(serve, "lf-inner-bound", view))
    inner = page.locator("#inner")
    expect(inner).to_have_attribute("data-lf-more-after", "")
    expect(inner).to_have_attribute("data-lf-scrolls", re.compile(".*"))
    assert inner.evaluate("el => getComputedStyle(el).position") == "relative"


def test_a_bounded_box_that_scrolls_itself_has_its_edges_and_slot(browser, serve):
    """A bounded box a widget draws with no inner box scrolls the bound itself, so it
    starts its own sticky-header slot and fades each edge it holds more beyond, though
    nothing marks it a scroller."""
    view = """(h) => h.section.attr('id', 'own').pipe(asReadingRegion({name: '', bound: 'start'}))
    .attr('style', 'max-block-size:60px;overflow:auto;width:140px;white-space:nowrap')
    .children(h.span.attr('style', 'display:inline-block;width:320px')
      .children('Wide'))"""
    page = open_page(browser, widget_page(serve, "lf-own-bound", view))
    own = page.locator("#own")
    expect(own).to_have_attribute("data-lf-scrolls", re.compile(".*"))
    expect(own).to_have_attribute("data-lf-more-after", "")
    expect(own).not_to_have_attribute("data-lf-more-before", "")
    own.evaluate("el => { el.scrollLeft = el.scrollWidth; }")
    expect(own).to_have_attribute("data-lf-more-before", "")
    expect(own).not_to_have_attribute("data-lf-more-after", "")
    assert own.evaluate("el => getComputedStyle(el).position") == "relative"


def test_a_box_a_script_unmarks_or_clips_loses_its_edge_and_slot(browser, serve):
    """A script that takes `lf-scroll` off a box the page wrote withdraws the box's
    marks, though its own CSS still scrolls it; and a `pre` a script made, which scrolls
    as a block whatever its class says, loses them once the script clips it."""
    wide = '<span style="display:inline-block;width:900px">Wide</span>'
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Unmarked scrollers",
                '<div id="own" class="lf-scroll"'
                f' style="width:200px;overflow-x:auto;white-space:nowrap">{wide}</div>',
            )
        ),
    )
    page.evaluate(
        """() => {
          const pre = document.createElement('pre');
          pre.id = 'made';
          pre.className = 'lf-scroll';
          pre.style.cssText = 'width:200px;white-space:pre';
          pre.textContent = 'a long line of code '.repeat(20);
          document.querySelector('main').append(pre);
        }"""
    )
    own, made = page.locator("#own"), page.locator("#made")
    for box in (own, made):
        expect(box).to_have_attribute("data-lf-more-after", "")
        expect(box).to_have_attribute("data-lf-scrolls", re.compile(".*"))
    page.evaluate(
        """() => {
          document.getElementById('own').classList.remove('lf-scroll');
          const made = document.getElementById('made');
          made.classList.remove('lf-scroll');
          made.style.overflow = 'clip';
        }"""
    )
    for box in (own, made):
        expect(box).not_to_have_attribute("data-lf-more-after", "")
        expect(box).not_to_have_attribute("data-lf-scrolls", re.compile(".*"))


def test_a_scroller_a_dependency_builds_marks_its_edges(browser, serve):
    """A widget hands a box its view draws to a dependency, which builds the box that
    scrolls; the widget marks that box `data-lf-scroll`, since no view of its draws it,
    and its edges fade as a drawn scroller's do."""
    module = """import {Component, Effect, Html, Mount, Schema} from '/vendor/effect-ui.js';
import { defineWidget, widgetProps, drawRoot } from '/runtime/effect-widget.js';
const Build = Mount.make('BuildScroller', {args: {}}, (node) => Effect.sync(() => {
  const box = document.createElement('div');
  box.id = 'built';
  box.setAttribute('data-lf-scroll', '');
  box.style.cssText = 'width:200px;overflow-x:auto;white-space:nowrap';
  box.innerHTML = '<span style="display:inline-block;width:900px">Wide</span>';
  node.append(box);
  return Component.noop;
}));
export default defineWidget('lf-built', Html.component({
  name: 'Built', props: Schema.Struct(widgetProps), model: Schema.Null,
  message: Schema.Never,
}).make({init: () => null, update: {}, view: (h) => drawRoot(h, (root) => root.children(h.div.onMount(Build({}))))}));"""
    entry = {
        "description": "A box a dependency builds.",
        "attributes": {"properties": {}, "required": ["id"]},
        "content": "empty",
    }
    page = open_page(
        browser,
        serve(
            leaf_page("Built", '<lf-built id="probe"></lf-built>'),
            layer_widgets={"lf-built.js": module},
            layer_registry={"lf-built": entry},
        ),
    )
    built = page.locator("#built")
    expect(built).to_have_attribute("data-lf-more-after", "")
    expect(built).to_have_attribute("data-lf-scrolls", re.compile(".*"))


def widget_page(serve, tag, view, *, model="Schema.Null", update="{}", content=""):
    """A page holding one layer widget `tag` whose component draws `view`, and
    `content` after it."""
    module = f"""import {{Html, Schema, UiSchema}} from '/vendor/effect-ui.js';
import {{defineWidget, drawRoot, widgetProps, asReadingRegion}} from '/runtime/effect-widget.js';
const Message = UiSchema.TaggedEnum({{Next: {{}}}});
export default defineWidget('{tag}', Html.component({{
  name: 'Probe', props: Schema.Struct(widgetProps), model: {model}, message: Message,
}}).make({{init: () => {"0" if model == "Schema.Int" else "null"}, update: {update},
  view: (h, model) => drawRoot(h, (root) => root.children(({view})(h, model)))}}));"""
    entry = {
        "description": "A reader the test draws.",
        "attributes": {"properties": {}, "required": ["id"]},
        "content": "empty",
    }
    return serve(
        leaf_page("Probe", f'<{tag} id="probe"></{tag}>{content}'),
        layer_widgets={f"{tag}.js": module},
        layer_registry={tag: entry},
    )


def test_words_that_widen_a_scroller_mark_the_edge_they_pass(browser, serve):
    """Words that grow past a scroller's width, without resizing the scroller or any box
    it holds, mark the edge they pass: words a widget's view draws anew, the line of a
    `pre` a revision lengthens, and text a page's script adds to a line."""
    view = """(h, wide) => h.section.children(
    h.button.on('click', Message.Next()).children('Widen'),
    h.div.attr('id', 'box')
      .attr('style', 'width:200px;overflow-x:auto;white-space:nowrap')
      .pipe(asReadingRegion({name: ''}))
      .children(h.span.children(wide ? 'wide words '.repeat(40) : 'short')))"""

    def content(line):
        return "".join(
            f'<pre id="{id}" style="width:200px;white-space:pre">{text}</pre>'
            for id, text in (("code", line), ("scripted", "short"))
        )

    url = widget_page(
        serve,
        "lf-widen",
        view,
        model="Schema.Int",
        update="{Next: ($) => $.set($.model + 1)}",
        content=content("short"),
    )
    page = open_page(browser, live_url(url))
    box, code = page.locator("#box"), page.locator("#code")
    scripted = page.locator("#scripted")
    rendered(page)
    for scroller in (box, code, scripted):
        expect(scroller).not_to_have_attribute("data-lf-more-after", "")

    page.get_by_role("button", name="Widen").click()
    expect(box).to_have_attribute("data-lf-more-after", "")
    stamp_page(
        serve.page_dir,
        leaf_page(
            "Probe",
            '<lf-widen id="probe"></lf-widen>' + content("a long line of code " * 30),
        ),
        "lengthen the line",
    )
    wait_for_revision(page, 2)
    expect(code).to_have_attribute("data-lf-more-after", "")
    scripted.evaluate(
        """pre => { const words = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
          let last = null;
          while (words.nextNode()) last = words.currentNode;
          last.appendData(' and more words'.repeat(30)); }"""
    )
    expect(scripted).to_have_attribute("data-lf-more-after", "")


def test_a_box_a_view_rebounds_and_names_keeps_both_its_regions(browser, serve):
    """A box its view bounds, unbounds, then names `bound` and bounds again holds the
    named region and the bound's region at once, each under an id of its own, and its
    widget stays drawn."""
    states = "[{name: '', bound: 'start'}, {name: ''}, {name: 'bound', bound: 'end'}]"
    view = f"""(h, shown) => h.section.children(
    h.button.on('click', Message.Next()).children('Next'),
    h.div.attr('id', 'box').style({{height: '120px', overflow: 'auto'}})
      .pipe(asReadingRegion({states}[Math.min(shown, 2)]))
      .children(Array.from({{length: 40}}, (_, row) => h.p.children(`Row ${{row}}`))))"""
    page = open_page(
        browser,
        widget_page(
            serve,
            "lf-rebound",
            view,
            model="Schema.Int",
            update="{Next: ($) => $.set($.model + 1)}",
        ),
    )
    regions = """async () => (await window.__lfCheckApi()).readingRegions()
      .filter(({body}) => body.id === 'box').map(({id}) => id).sort()"""
    held = [page.evaluate(regions)]
    for _ in range(2):
        page.get_by_role("button", name="Next").click()
        rendered(page)
        held.append(page.evaluate(regions))
    expect(page.locator("#probe")).not_to_have_attribute(
        "data-lf-failed", re.compile(".*")
    )
    assert held[:2] == [["lf-region:box:bound"], []], held
    assert len(held[2]) == 2 and "lf-region:box:bound" in held[2], held


def test_a_bound_a_widget_draws_on_an_authored_child_holds_its_region(browser, serve):
    """A widget that bounds an authored child through `drawSource`'s overrides makes it a
    bounded reading region, which opens at its end."""
    module = """import {Html, Schema} from '/vendor/effect-ui.js';
import { defineWidget, drawSource, widgetProps, drawRoot } from '/runtime/effect-widget.js';
export default defineWidget('lf-bounds-child', Html.component({
  name: 'BoundsChild', props: Schema.Struct(widgetProps), model: Schema.Null,
  message: Schema.Never,
}).make({init: () => null, update: {}, view: (h) =>
  drawRoot(h, (root) => root.children(h.span.attr('data-lf-authored', '').style({display: 'contents'}).children(
    (h.props.children ?? []).map((child) => typeof child === 'string' ? child
      : drawSource(h, child, {attrs: {'data-lf-bound': 'end'}})))))}));"""
    entry = {
        "description": "A widget that bounds its authored child.",
        "attributes": {"properties": {}, "required": ["id"]},
        "content": "markup",
        "example": '<lf-bounds-child id="example"><div id="x"></div></lf-bounds-child>',
    }
    page = open_page(
        browser,
        serve(
            leaf_page(
                "A bounded child",
                '<lf-bounds-child id="probe"><div id="child" style="--lf-bound: 120px">'
                + "<p>Entry</p>" * 40
                + "</div></lf-bounds-child>",
            ),
            layer_widgets={"lf-bounds-child.js": module},
            layer_registry={"lf-bounds-child": entry},
        ),
    )
    region = """async () => (await window.__lfCheckApi())
      .readingRegion('lf-region:child:bound')?.body.id ?? null"""
    assert page.evaluate(region) == "child"
    page.wait_for_function(
        """() => { const log = document.getElementById('child');
          return log.scrollHeight > log.clientHeight
            && log.scrollHeight - log.scrollTop - log.clientHeight <= 2; }"""
    )


def test_a_region_inside_another_of_its_name_keeps_its_own_identity(browser, serve):
    """A widget's region nested in another of the same name stands on its own box,
    and the outer one is the host's region, so `d` from the widget's heading scrolls
    the outer reader."""
    region = "el => el.pipe(asReadingRegion({name: 'reader'}))"
    view = f"""(h) => {{
    const reader = {region};
    return h.section.attr('id', 'host').attr('data-lf-scroll-host', 'reader').children(
      h.header.children(h.button.children('Heading')),
      reader(h.div.attr('id', 'outer').style({{height: '160px', overflow: 'auto'}}))
        .children(
          reader(h.div.attr('id', 'inner').style({{height: '80px', overflow: 'auto'}}))
            .children(h.p.style({{height: '1200px'}}).children('Inner reading')),
          h.p.style({{height: '1000px'}}).children('Outer reading')));
  }}"""
    page = open_page(browser, widget_page(serve, "lf-nested", view))
    regions = page.evaluate(
        """async () => (await window.__lfCheckApi()).readingRegions()
          .filter(({body}) => ['outer', 'inner'].includes(body.id))
          .map(({id, host, body}) => [body.id, host.id, id])"""
    )
    assert sorted(regions) == [
        ["inner", "inner", "lf-region:inner:reader"],
        ["outer", "host", "lf-region:host:reader"],
    ]
    page.get_by_role("button", name="Heading").click()
    page.keyboard.press("d")
    scrolled = "['outer', 'inner'].filter(id => document.getElementById(id).scrollTop)"
    page.wait_for_function(f"{scrolled}.length")
    assert page.evaluate(scrolled) == ["outer"]


def test_a_region_whose_view_stops_naming_a_subject_shows_none(browser, serve):
    """A region's view that leaves `subject` out shows no subject, as `null` does, so
    a reader returning to the earlier subject is returned to their place in it."""
    view = """(h, shown) => h.section.children(
    h.button.on('click', Message.Next()).children('Switch'),
    h.div.attr('id', 'reader')
      .pipe(asReadingRegion(shown % 2 ? {name: 'reader'} : {name: 'reader', subject: 'a'}))
      .children(shown % 2 ? 'No subject' : 'Subject A'))"""
    page = open_page(
        browser,
        widget_page(
            serve,
            "lf-subjects",
            view,
            model="Schema.Int",
            update="{Next: ($) => $.set($.model + 1)}",
        ),
    )
    subject = """async () => (await window.__lfCheckApi()).readingRegions()
      .find(({body}) => body.id === 'reader').subject"""
    shown = []
    for text in ["Subject A", "No subject", "Subject A"]:
        expect(page.locator("#reader")).to_have_text(text)
        rendered(page)
        shown.append(page.evaluate(subject))
        page.get_by_role("button", name="Switch").click()
    assert shown == ["a", None, "a"]


def test_a_subject_regains_its_place_on_a_box_another_region_also_holds(browser, serve):
    """On a bounded box that a widget's named region also holds, a reader who returns to
    a subject is returned to where they left it, not where they read the other one."""
    view = """(h, shown) => {
  const box = h.div.attr('id', 'reader').style({height: '240px', overflow: 'auto'});
  const held = box.pipe(asReadingRegion(shown === 0 ? {name: '', bound: ''}
    : shown % 2 ? {name: 'reader', subject: 'a', bound: ''} : {name: 'reader', bound: ''}));
  return h.section.children(
    h.button.on('click', Message.Next()).children('Switch'),
    held.children(Array.from({length: 130}, (_, row) =>
      h.p.children(`Row ${row} of ${shown % 2 ? 'subject A' : 'no subject'}`))));
}"""
    page = open_page(
        browser,
        widget_page(
            serve,
            "lf-shared-box",
            view,
            model="Schema.Int",
            update="{Next: ($) => $.set($.model + 1)}",
        ),
    )
    page.evaluate("async () => { window.regionsApi = await window.__lfCheckApi(); }")
    page.wait_for_function(
        """() => window.regionsApi.readingRegions()
          .some(({id}) => id === 'lf-region:reader:bound')"""
    )
    reader = page.locator("#reader")
    switch = page.get_by_role("button", name="Switch")
    switch.click()
    expect(reader).to_contain_text("Row 0 of subject A")
    rendered(page)
    for amount in [550, 950]:
        before = reader.evaluate("box => box.scrollTop")
        reader.hover()
        page.mouse.wheel(0, amount)
        page.wait_for_function(
            "before => document.querySelector('#reader').scrollTop > before",
            arg=before,
        )
        scroll_settled(page, "#reader")
        switch.click()
        rendered(page)
    expect(reader).to_contain_text("Row 0 of subject A")
    assert reader.evaluate("box => box.scrollTop") == pytest.approx(550, abs=1)


def test_user_view_context_reads_the_documents_forced_scheme(browser, serve):
    """The effective document scheme can override the user's OS preference."""
    source = leaf_page(
        "Forced scheme",
        '<h1 id="heading">A dark document</h1>',
        head="<style>:root { color-scheme: only dark; }</style>",
    )
    context = browser.new_context(color_scheme="light")
    open_page(browser, serve(source), context=context)
    observed = wait_for(
        lambda: user_views_model.read_user_views(serve.page_dir, 1)["sessions"],
        lambda records: bool(records) and records[0]["checks"] is not None,
        failure="the forced document scheme never reached the agent view",
    )[0]
    assert observed["color_scheme"] == "dark"
    assert observed["checks"]["color_scheme"] == "dark"
