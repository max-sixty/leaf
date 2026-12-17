"""Tests scheduled by the measured cost of their boundary."""

import json

import pytest
from browser.test_public_api import output_package
from interact_support import add_test_widget
from model_folds import leaf_page
from playwright.sync_api import expect
from render_harness import open_page, resized, scroll_settled

from leaf.pages.render_check.version import _render_page
from leaf.pages.render_check.widget_quality import widget_findings
from leaf.source.render_probes import RENDER_VIEWPORT, SERVED_TIMEOUT_MS
from leaf.source.revision_artifact import read_artifact


@pytest.mark.parametrize("ending", ["removed", "navigated"])
def test_render_check_keeps_departed_samples_invalid_outputs(
    tmp_path, browser, serve, ending
):
    package = tmp_path / "sample-output-package"
    output_package(package, {"count": "wrong"})
    url = serve(
        leaf_page(
            "Sample output",
            "<h1>Example producers</h1>"
            + "".join(
                f"""<lf-sample id="example-{n}" label="producer example {n}">
  <template id="example-page-{n}" data-sample>
    <lf-output-proof id="proof">Output example.</lf-output-proof>
  </template>
</lf-sample>"""
                for n in range(3)
            ),
        ),
        packages=(package,),
    )
    artifact = read_artifact(serve.page_dir, 1)
    pages = []

    def leave_samples(page, registry):
        assert len(page.frames) == 4
        if ending == "removed":
            page.locator("lf-sample").evaluate_all(
                "els => els.forEach(el => el.remove())"
            )
        else:
            for frame in page.frames[1:]:
                frame.goto("about:blank")

    findings, _, complete = _render_page(
        browser.unwatched,
        url,
        RENDER_VIEWPORT,
        SERVED_TIMEOUT_MS,
        pages,
        then=leave_samples,
        page_declarations=artifact.page_declarations,
    )
    assert complete
    failures = [f for f in findings if f.code == "invalid-output"]
    assert len(failures) == 3
    for failure in failures:
        assert failure.values["owner"] == "package"
        assert "/api/samples/" in failure.values["document"]
        assert "$.count" in failure.values["error"]


@pytest.mark.parametrize("value", [{"count": 3}, {"count": "wrong"}])
def test_package_render_checks_every_exercised_output_before_withdrawal(
    tmp_path, browser, value
):
    package = tmp_path / "output-package"
    output_package(package, value)
    failures = [
        f for f in widget_findings(browser.unwatched, package) if f.severity == "error"
    ]
    if isinstance(value["count"], int):
        assert failures == []
    else:
        assert failures
        assert all(f.code == "invalid-output" for f in failures)
        failure = failures[0]
        assert failure.at == "<lf-output-proof id=proof>"
        assert failure.values["owner"] == "package"
        assert failure.values["output"] == "count"
        assert failure.values["contract"] == "count"
        assert "$.count" in failure.values["error"]
        assert "<lf-output-proof id=proof> (package producer)" in str(failure)


def test_a_package_s_own_views_get_the_address_back_and_their_places(
    tmp_path, browser, serve
):
    """A package's widget that shows one member at a time, and says its members are
    the page's views, gets what a root view holder gets from Leaf, by showing each member
    with `viewsOf` and nothing more (extending-leaf.md, "Where a widget keeps its state"):
    the open member is named in the address, a press adds a history entry and a reveal
    adds none, a member reopens where the user last read it, Back returns to the
    member and to the place read on that entry, and a direct fragment load opens the
    owning member while keeping its deeper fragment."""
    package = tmp_path / "chapters-package"
    tag = "lf-chapters"
    add_test_widget(package, tag, upgrade=True)
    registry = json.loads((package / "registry.json").read_text())
    registry[tag] |= {"views": {"members": "section"}, "flow": True}
    (package / "registry.json").write_text(json.dumps(registry, indent=2))
    # The nav is a sticky header as the references have a package state one
    # (extending-leaf.md, "Reading regions, sticky headers, motion, and notices"),
    # with no z-index: Leaf keeps a holder's own parts over its isolated members.
    with (package / "defaults.css").open("a") as theme:
        theme.write(
            f"\n{tag} {{ --top-outer: var(--lf-top); }}\n"
            f"{tag} nav {{\n"
            "  position: sticky;\n"
            "  top: var(--lf-top);\n"
            "  block-size: 2.5rem;\n"
            "  background: var(--lf-paper);\n"
            "}\n"
            f"{tag} section {{ --lf-top: calc(var(--top-outer) + 2.5rem); }}\n"
        )
    (package / "widgets" / f"{tag}.js").write_text(
        'import { Command, Component, Effect, Html, Mount, Option, Queue, Renderer, Schema, Stream, UiSchema } from "/vendor/effect-ui.js";\n'
        'import { defineWidget, drawRoot, drawSource, viewsOf, widgetProps } from "/runtime/effect-widget.js";\n'
        "const Message = UiSchema.TaggedEnum({\n"
        "  Selected: { id: Schema.String },\n"
        "  Revealed: { id: Schema.String },\n"
        "});\n"
        'const ChaptersRoot = Renderer.ref("Chapters.root");\n'
        'const ShowChapter = Command.make("ShowChapter", { args: { id: Schema.String, from: Schema.NullOr(Schema.String) } }, ({ id, from }) =>\n'
        "  Effect.gen(function* () {\n"
        "    const refs = yield* Renderer.Refs;\n"
        "    const host = Option.getOrNull(yield* refs.lookup(ChaptersRoot));\n"
        "    const views = host && viewsOf(host);\n"
        "    const member = views?.members.find((m) => m.id === id) ?? null;\n"
        "    const left = views?.members.find((m) => m.id === from) ?? null;\n"
        "    if (member) yield* views.show(member, left);\n"
        "    return Component.noop;\n"
        "  }),\n"
        ");\n"
        'const TrackChapters = Mount.makeStream("TrackChapters", { args: {} }, (host) =>\n'
        "  Stream.callback((queue) =>\n"
        "    Effect.gen(function* () {\n"
        "      const views = viewsOf(host);\n"
        "      window.__revealedChapters = [];\n"
        "      const opening = (yield* views.opening()) ?? views.members[0];\n"
        "      if (opening) yield* views.show(opening);\n"
        "      yield* Stream.runForEach(views.reveals, (member) =>\n"
        "        Effect.sync(() => {\n"
        "          window.__revealedChapters.push(member.id);\n"
        "          Queue.offerUnsafe(queue, Message.Revealed({ id: member.id }));\n"
        "        }),\n"
        "      );\n"
        "    }),\n"
        "  ),\n"
        ");\n"
        "const Chapters = Html.component({\n"
        f'  name: "{tag}",\n'
        "  props: Schema.Struct(widgetProps),\n"
        "  model: Schema.Struct({ open: Schema.NullOr(Schema.String) }),\n"
        "  message: Message,\n"
        "}).make({\n"
        "  init: () => ({ open: null }),\n"
        "  update: {\n"
        "    Selected: ($, { id }) => $.evolve({ open: id }).run(ShowChapter.make({ id, from: $.model.open ?? $.props.activeView ?? null })),\n"
        "    Revealed: ($, { id }) => $.evolve({ open: id }),\n"
        "  },\n"
        "  view: (h, model) => {\n"
        "    const children = h.props.children ?? [];\n"
        '    const sections = children.filter((child) => typeof child !== "string" && child.tag === "section");\n'
        "    const activeId = model.open ?? h.props.activeView ?? sections[0]?.attrs.id ?? null;\n"
        "    return drawRoot(h, (root) => root\n"
        "      .ref(ChaptersRoot)\n"
        '      .attr("data-lf-page-views", "")\n'
        "      .onMount(TrackChapters({}))\n"
        "      .children(\n"
        '        h.nav.attr("data-lf-gen", "1").children(\n'
        "          sections.map((section) => {\n"
        '            const id = section.attrs.id ?? "";\n'
        "            return h.button\n"
        "              .key(id)\n"
        '              .attr("type", "button")\n'
        '              .attr("aria-pressed", String(id === activeId))\n'
        '              .on("click", Message.Selected({ id }))\n'
        '              .children(section.attrs["aria-label"] ?? id);\n'
        "          }),\n"
        "        ),\n"
        "        h.div\n"
        '          .attr("data-lf-authored", "")\n'
        '          .style({ display: "contents" })\n'
        "          .children(\n"
        "            children.map((child) => {\n"
        '              if (typeof child === "string" || child.tag !== "section")\n'
        "                return drawSource(h, child);\n"
        '              const isOpen = (child.attrs.id ?? "") === activeId;\n'
        "              return drawSource(h, child, {\n"
        '                attrs: { "data-lf-view": "", hidden: isOpen ? undefined : "" },\n'
        "              });\n"
        "            }),\n"
        "          ),\n"
        "      ));\n"
        "  },\n"
        "});\n"
        f'export default defineWidget("{tag}", Chapters);\n'
    )
    chapters = "".join(
        f'<section id="{name.lower()}" aria-label="{name}">'
        + (
            '<p><a id="jump-two-p25" href="#two-p25">Jump to Chapter Two p25</a></p>'
            if name == "One"
            else ""
        )
        + "".join(
            f'<p id="{name.lower()}-p{line}">Chapter {name}, paragraph {line}, goes on '
            f"with step {line} of its own account.</p>"
            for line in range(60)
        )
        + "</section>"
        for name in ("One", "Two")
    )
    url = serve(
        leaf_page(
            "Chapters", f'<h1>Chapters</h1><{tag} id="chapters">{chapters}</{tag}>'
        ),
        packages=(package,),
    )
    page = open_page(browser, url)
    resized(page, 1280, 720)

    def press(name):
        # The nav sticks, and Locator.click would scroll it back to its box in flow.
        box = page.get_by_role("button", name=name, exact=True).bounding_box()
        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        return at()

    def at():
        page.wait_for_function("navigation.transition === null")
        scroll_settled(page)
        return page.evaluate("scrollY")

    def read_to(top):
        page.evaluate("top => scrollTo({top, behavior: 'instant'})", top)
        return at()

    def entries():
        return page.evaluate("navigation.entries().length")

    one, two = page.locator("#one"), page.locator("#two")
    # Arriving with no fragment names the open member, on the entry the user is on.
    expect(one).to_be_visible()
    assert page.url.endswith("#one")
    arrived = entries()
    one_first = read_to(700)
    # A press is the user's step: a new entry that names the member. One never read
    # opens at its start, flush under the header stuck over it, since the page stands
    # past that.
    two_start = press("Two")
    expect(two).to_be_visible()
    assert page.url.endswith("#two")
    assert entries() == arrived + 1
    edges = page.evaluate(
        """() => ({
          member: document.querySelector('#two').getBoundingClientRect().top,
          header: document.querySelector('#chapters nav').getBoundingClientRect().bottom,
        })"""
    )
    assert edges["member"] == pytest.approx(edges["header"], abs=1), edges
    two_read = read_to(two_start + 500)
    # Each member reopens where the user last read it.
    assert press("One") == pytest.approx(one_first, abs=2)
    one_second = read_to(one_first + 400)
    assert press("Two") == pytest.approx(two_read, abs=2)
    assert entries() == arrived + 3
    # Back returns to each entry's member, and to the place read on that entry: One's
    # first entry was left at its first place, though One was read further since.
    for member, place in ((one, one_second), (two, two_read), (one, one_first)):
        page.go_back()
        expect(member).to_be_visible()
        assert at() == pytest.approx(place, abs=2)
    assert page.url.endswith("#one")
    # A reveal, as Leaf's travel makes one, names the member on the entry the user is
    # on and adds no entry.
    page.evaluate(
        """async () => {
          const {reveal} = await window.__lfCheckApi();
          const {retainUserIntent} = await window.__lfWidgetApi();
          reveal(document.querySelector('#two'), retainUserIntent());
        }"""
    )
    expect(two).to_be_visible()
    expect(one).to_be_hidden()
    page.wait_for_function("navigation.transition === null")
    assert page.url.endswith("#two")
    assert entries() == arrived + 3
    assert page.evaluate("navigation.currentEntry.index") == arrived - 1
    assert page.evaluate("window.__revealedChapters") == ["one", "two", "one", "two"]

    # Native same-document fragment navigation into an already-hidden member goes through
    # Leaf's travel, which reveals the owning chapter, preserves `#two-p25`, emits once on
    # `views.reveals`, and adds only the navigation's own entry (no replay).
    press("One")
    expect(one).to_be_visible()
    expect(two).to_be_hidden()
    before_jump_entries = entries()
    before_jump_reveals = len(page.evaluate("window.__revealedChapters"))
    page.locator("#jump-two-p25").click()
    expect(two).to_be_visible()
    expect(one).to_be_hidden()
    page.wait_for_function("navigation.transition === null")
    assert page.url.endswith("#two-p25")
    assert entries() == before_jump_entries + 1
    expect(page.get_by_role("button", name="Two", exact=True)).to_have_attribute(
        "aria-pressed", "true"
    )
    assert page.evaluate("window.__revealedChapters")[before_jump_reveals:] == ["two"]

    # Native fragment load before runtime interception opens the owning member and
    # preserves the deeper fragment rather than clobbering it to `#two`.
    direct = open_page(browser, f"{url}#two-p25")
    expect(direct.locator("#two")).to_be_visible()
    expect(direct.locator("#one")).to_be_hidden()
    assert direct.url.endswith("#two-p25")
