"""Ephemeral servers for exact candidate documents and package worked examples."""

import contextlib
import re
import struct
import tempfile
import zlib
from pathlib import Path

from leaf.base.schema import DIR_FILES, MEDIA_DIR
from leaf.pages.hosting import TemporaryPageServer
from leaf.pages.page_snapshot import PageSnapshot, capture_page_snapshot
from leaf.pages.vendoring import start_throwaway_page
from leaf.source.capture_refusals import ArtifactError
from leaf.source.layer import LayerComposition
from leaf.source.package import Package
from leaf.source.registry.contract import element_declarations, package_declarations
from leaf.source.revision_artifact import capture_artifact
from leaf.source.structure import SourceDocument
from leaf.source.vocabulary import read_page_registry

MEDIA_REFERENCE = re.compile(f"/{MEDIA_DIR}/{DIR_FILES[MEDIA_DIR]}")

# Where a page of examples stands: the `main` it opens and closes in, by its Layout.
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


class UnreadablePage(Exception):
    """A page of worked examples whose capture or media setup failed."""


@contextlib.contextmanager
def preview_server(
    page_dir: Path,
    snapshot: PageSnapshot,
):
    """Serve a captured reading without holding a mutable page's locks.

    Its own key, not the machine's: this server is loopback-only and lives for the
    length of a `with`, so it neither needs nor should mint the access every page
    here is read with. The listener owns its cookie name, so opening a preview
    does not replace another same-host server's key in the browser's jar.

    The server runs this Leaf's runtime and serves its probes beside it
    (`runtime_selection`), so the probes read the runtime they were written for
    whichever Leaf initialized the page.
    """
    with TemporaryPageServer(
        page_dir, page_options={"page_snapshot": snapshot}
    ) as server:
        yield server.url


def own_tags(package: Package) -> list[str]:
    """The widget tags the package's own `registry.json` declares, in its order."""
    return list(element_declarations(package_declarations(package)))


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


def worked_examples(
    package: Package, composition: LayerComposition
) -> tuple[list[str], list[tuple[str, SourceDocument]]]:
    """The widget tags `package` declares (`own_tags`), and the pages of their worked
    examples under `composition`, each with its Layout's name."""
    tags = own_tags(package)
    return tags, [
        (layout, SourceDocument(html))
        for layout, html in example_pages(composition.vocabulary.registry, tags)
    ]


def _blank_image(suffix: str) -> bytes:
    """A plain 1200x750 stand-in image in SVG or PNG format."""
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


@contextlib.contextmanager
def served_examples(package: Package, pages):
    """Serve all worked-example pages from one throwaway page selecting `package`,
    yielding `[(layout, url, artifact), ...]` while every server stays live."""
    if not pages:
        yield []
        return
    with contextlib.ExitStack() as stack:
        page_dir = Path(
            stack.enter_context(tempfile.TemporaryDirectory(prefix="leaf-widgets-"))
        )
        start_throwaway_page(page_dir, package)
        candidate = read_page_registry(page_dir)
        (page_dir / MEDIA_DIR).mkdir(exist_ok=True)
        served = []
        for layout, document in pages:
            for reference in sorted(document.authoring.media_refs):
                if not MEDIA_REFERENCE.fullmatch(reference):
                    raise UnreadablePage(
                        f"{reference} isn't a media name a page serves"
                    )
                image = page_dir / reference.lstrip("/")
                image.write_bytes(_blank_image(image.suffix))
            try:
                artifact = capture_artifact(page_dir, document, candidate.registry)
            except ArtifactError as error:
                raise UnreadablePage(str(error)) from error
            snapshot = capture_page_snapshot(
                page_dir, document, 1, url="/", artifact=artifact
            )
            url = stack.enter_context(preview_server(page_dir, snapshot))
            served.append((layout, url, snapshot.candidate))
        yield served
