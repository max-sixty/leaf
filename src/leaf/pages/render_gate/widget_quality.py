"""Widget quality: how a package's own widgets behave on a page, told to their author.

Presentation findings here are advice for whoever writes the widget. Output contract
violations are errors, shared with `page check --render`: a page cannot rely on invalid
data, and the finding names the producer whose author must fix it. A press that throws
is an error too (`press-threw`).

The report renders the package's worked examples (`example`) under the layer the
package appears in (`layer.package_layer_inputs`), and reads only the tags the
package's own `registry.json` declares. Examples share a page where their ids allow,
so an example that points at another's element finds it, and a page costs one render
however many examples it holds; the next page starts where an example's ids would
repeat one already on the page. Each page is read
twice, once as a column document and once in the pane of a full-height workspace (`WRAPPERS`), since a widget meets both and
what holds its height or its width differs between them; a finding of its layout names
which one it was read in (`layout`). A page is rendered as authored, without `page check`:
an example may point at data or an element a package cannot carry, and what the report
reads is the widget, not the page. A package carries no media either, so a blank
image stands in for each one an example names.

Each check reports its code in a finding (`findings.Finding`), with the widget's
tag in its values:

- `example`: each of the package's tags appears in some worked example, since a tag no
  example shows is one no other check reads.
- `grows-with-content`: a box in the widget holds its own height and scrolls inside it,
  where a widget in ordinary flow grows with what it holds (`../../../../browser/AGENTS.md`,
  "The page holds still under the user's aim"). A box that needs a scroll of its own says so with
  `--lf-holds-height: 1`, as a bounded block does. Its reading is `heldScrollers` in
  `render-checks/widgets.js`, which names a box that scrolls vertically now, or that
  asks to and overflows once a tall block is added to it. It writes the page and puts
  it back, so it is taken after the readings that only read.
- `press-threw`: pressing one of the widget's controls made the runtime report a
  failure, such as a handler that throws, which fails the check as a report at first
  paint does (`page_code.py`). The pass (`_presses`) presses each control the widget
  offers (`nextPress` in `render-checks/widgets.js`), typing made-up words into a
  field, and finds each next control on the page as the last press left it, since a
  press can change what the next finds, as a confirm that replaces its buttons does.
  Each press's event is refused here, and a press that would take the page elsewhere
  is held (`scheme.answer_presses`), so the page changes only as far as the widget
  changes itself: a control that only the server's reading of a press would draw is
  not reached, and neither is a sequence the author has in mind, such as a press,
  Undo, then an answer. A press runs the widget's own code, the same in either Layout,
  so the pass runs on the column page alone, after the other readings, since it
  changes the page.
- `shows-context-keys`: a command that declares context keys, the aliases a widget
  offers for pressing a control from elsewhere, also declares a `bindingBadge`, so the
  page shows the key it adds (`../../../../skills/leaf/references/extending-leaf.md`, "Commands and
  keyboard routes"). Its reading is `unshownContextKeys` in `render-checks/widgets.js`,
  which reads the declarations rather than the keys reachable now.
"""

import re
import struct
import tempfile
import zlib
from pathlib import Path

from leaf.base.findings import Finding, element_at
from leaf.base.schema import DIR_FILES, MEDIA_DIR
from leaf.pages.page_snapshot import capture_page_snapshot
from leaf.pages.render_gate.page_code import PageCode
from leaf.pages.render_gate.preview import preview_server
from leaf.pages.render_gate.scheme import answer_presses, collect_page_errors, served
from leaf.pages.vendoring import start_throwaway_page
from leaf.source.capture_refusals import ArtifactError
from leaf.source.data_contracts import output_findings
from leaf.source.layer import checked_layer_inputs, compose_layer, package_layer_inputs
from leaf.source.registry.contract import (
    element_declarations,
    read_registry_declarations,
)
from leaf.source.render_checks import (
    RENDER_VIEWPORT,
    asked_again,
    close_render_page,
    evaluate_probe,
    install_driver,
    observe_output_documents,
    open_render_page,
    output_values,
    rendered,
    wait_for_probe,
    wait_until_ready,
)
from leaf.source.revision_artifact import capture_artifact
from leaf.source.structure import SourceDocument
from leaf.source.vocabulary import read_page_registry

MEDIA_REFERENCE = re.compile(f"/{MEDIA_DIR}/{DIR_FILES[MEDIA_DIR]}")

# Where a page of examples stands: the `main` it opens and closes in, by the Layout a
# finding names.
WRAPPERS = {
    "column": ("<main class='layout-column'>", "</main>"),
    "workspace": (
        (
            "<main class='layout-workspace'>"
            "<lf-pane id='worked-examples' label='Worked examples'><div>"
        ),
        "</div></lf-pane></main>",
    ),
}


def _finding(check: str, tag: str, id: str = "", **values) -> Finding:
    """One check's reading of one widget, named by its instance where the check read
    one."""
    return Finding(check, element_at(tag, id), {"tag": tag, **values})


class UnreadablePage(Exception):
    """A page of worked examples the page itself kept from being drawn and brought to
    presentation: errors it raised, a stage it never reached, or a capture refused.
    A browser that fails on its own raises its own error, which says nothing of the
    examples (`command.widget_quality`)."""


def own_tags(package: Path) -> list[str]:
    """The widget tags the package's own `registry.json` declares, in its order."""
    declarations = read_registry_declarations(package / "registry.json") or {}
    return list(element_declarations(declarations))


def example_pages(registry: dict, tags: list[str]) -> list[tuple[str, str]]:
    """The worked examples of `tags`, gathered into as few pages as their ids allow,
    each page once in every Layout of `WRAPPERS`, with the Layout's name."""
    pages = []
    ids = set()
    for tag in tags:
        if (example := registry[tag].get("example")) is None:
            continue
        own = SourceDocument(example, fragment=True).ids
        if not pages or own & ids:
            pages.append([])
            ids = set()
        pages[-1].append(example)
        ids |= own
    return [
        (
            layout,
            "<!doctype html>\n<html lang='en'>\n<head><title>Worked examples</title>"
            f"</head>\n<body>\n{opening}\n"
            + "\n".join(examples)
            + f"\n{closing}\n</body>\n</html>\n",
        )
        for examples in pages
        for layout, (opening, closing) in WRAPPERS.items()
    ]


def _blank_image(suffix: str) -> bytes:
    """A plain 1200x750 image in the format `suffix` names: SVG for `.svg`, and PNG
    for any raster suffix, which a browser decodes by its bytes whatever it is
    named."""
    width, height = 1200, 750
    if suffix == ".svg":
        return (
            f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" '
            f'height="{height}"/>'
        ).encode()

    def chunk(kind: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + kind
            + data
            + struct.pack(">I", zlib.crc32(kind + data))
        )

    rows = (b"\x00" + b"\xdd" * width) * height
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(rows))
        + chunk(b"IEND", b"")
    )


def _readings(
    browser, url: str, tags: list[str], *, press: bool
) -> tuple[list[dict], list[dict], list[dict], list[dict]]:
    """Unshown keys, held scrollers, published outputs, and where `press` asks, the
    presses that threw (`_presses`)."""
    from playwright.sync_api import TimeoutError as PlaywrightTimeout

    page = open_render_page(browser, viewport=RENDER_VIEWPORT)
    install_driver(page)
    errors = []
    collect_page_errors(page, errors)
    # The runtime's reports, which a failed press adds to; an example's preview writes
    # no log.
    code = PageCode(page)
    try:
        observe_output_documents(page)
        page.goto(asked_again(url))
        wait_until_ready(
            page, served(page, url, "/api/state").json(), fixed_server=True
        )
        wait_for_probe(page, "pageSettled")
        if errors:
            raise UnreadablePage("; ".join(found.said for found in errors))
        unshown = evaluate_probe(page, "unshownContextKeys", tags)
        held = evaluate_probe(page, "heldScrollers", tags)
        # Taken before the presses, which publish outputs of their own.
        outputs = list(output_values(page))
        return unshown, held, outputs, _presses(page, tags, code) if press else []
    except (PlaywrightTimeout, TimeoutError) as error:
        # The page never answered a wait. The wait's error names what never arrived,
        # and the errors the page reported say why, as in the render gate's
        # `no-runtime` finding.
        raise UnreadablePage(
            "; ".join([str(error).strip(), *(found.said for found in errors)])
        ) from error
    finally:
        close_render_page(page)


def _presses(page, tags: list[str], code: PageCode) -> list[dict]:
    """Press each control the widgets of `tags` offer, one at a time as `nextPress`
    finds it on the page as it now stands, and return each press the runtime reported
    a failure during, with the report's words as `text`.

    A press is a click at the control's centre, then for a field, its made-up words
    and Enter. Before the next press is chosen, the page has drawn what the press
    asked for, and the runtime has had its answer to any event the press sent."""
    answer_presses(page)
    threw = []
    pressed = []
    while (control := evaluate_probe(page, "nextPress", tags, pressed)) is not None:
        pressed.append([control["owner"], control["name"]])
        heard = len(code.reports)
        page.mouse.click(control["x"], control["y"])
        if control["words"] is not None:
            page.keyboard.type(control["words"])
            page.keyboard.press("Enter")
        rendered(page)
        wait_for_probe(page, "sendsAcked")
        rendered(page)
        threw += [
            {**control, "text": report.values["text"]}
            for report in code.reports[heard:]
        ]
    return threw


def served_examples(package: Path, pages):
    """Serve each page of examples in turn, from a page selecting `package` and
    thrown away after, yielding its Layout, URL and artifact while it is served."""
    with tempfile.TemporaryDirectory(prefix="leaf-widgets-") as temporary:
        page_dir = Path(temporary)
        start_throwaway_page(page_dir, package)
        candidate = read_page_registry(page_dir)
        (page_dir / MEDIA_DIR).mkdir(exist_ok=True)
        for layout, document in pages:
            for reference in sorted(document.authoring.media_refs):
                # Only a name the server serves gets a stand-in, which also keeps
                # every write inside the page: a name cannot hold a directory.
                if not MEDIA_REFERENCE.fullmatch(reference):
                    raise UnreadablePage(
                        f"{reference} isn't a media name a page serves"
                    )
                image = page_dir / reference.lstrip("/")
                image.write_bytes(_blank_image(image.suffix))
            try:
                artifact = capture_artifact(
                    page_dir,
                    document,
                    candidate.registry,
                    declaration_sources=candidate.declaration_sources,
                    widget_sources=candidate.widget_sources,
                )
            except ArtifactError as error:
                raise UnreadablePage(str(error)) from error
            snapshot = capture_page_snapshot(
                page_dir, document, 1, url="/", artifact=artifact
            )
            with preview_server(page_dir, snapshot) as url:
                yield layout, url, artifact


def _page_findings(
    browser,
    package: Path,
    pages: list[tuple[str, SourceDocument]],
    tags: list[str],
) -> list[Finding]:
    """`shows-context-keys`, `grows-with-content` and `press-threw` over each page of
    examples (`served_examples`)."""
    findings = []
    for layout, url, artifact in served_examples(package, pages):
        unshown, held, outputs, threw = _readings(
            browser, url, tags, press=layout == "column"
        )
        findings += output_findings(
            outputs,
            artifact.registry,
            artifact.implementations,
            artifact.declaration_sources,
        )
        findings += [
            _finding(
                "shows-context-keys",
                command["tag"],
                command["id"],
                layout=layout,
                command=command["command"],
            )
            for command in unshown
        ]
        findings += [
            _finding(
                "grows-with-content",
                box["tag"],
                box["id"],
                layout=layout,
                box=box["at"],
                height=box["height"],
            )
            for box in held
        ]
        findings += [
            _finding(
                "press-threw",
                press["tag"],
                press["id"],
                control=press["name"],
                text=press["text"],
            )
            for press in threw
        ]
    return findings


def worked_examples(
    package: Path,
) -> tuple[list[str], list[tuple[str, SourceDocument]]]:
    """The widget tags `package` declares (`own_tags`), and the pages of their worked
    examples under the layer the package appears in (`example_pages`), each with its
    Layout's name."""
    tags = own_tags(package)
    composition = compose_layer(checked_layer_inputs(package_layer_inputs(package)))
    return tags, [
        (layout, SourceDocument(html))
        for layout, html in example_pages(composition.vocabulary.registry, tags)
    ]


def widget_findings(browser, package: Path) -> list[Finding]:
    """Every check's findings for the widgets `package` declares, read in `browser`.

    Raises `UnreadablePage` where a page of its examples cannot be drawn, which leaves
    nothing to read."""
    package = package.resolve()
    tags, pages = worked_examples(package)
    shown = {record["tag"] for _, page in pages for record in page.lf_elements}
    findings = [_finding("example", tag) for tag in tags if tag not in shown]
    if pages:
        findings += _page_findings(browser, package, pages, tags)
    return findings
