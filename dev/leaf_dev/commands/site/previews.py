"""Regenerate the public catalog's stills and the README's demo assets.

The public gallery shows a real first viewport for each example, and the README and
site card show the demo scene, while the site build deliberately needs no browser.
The catalog JPEGs live under `examples/` and the demo GIF, README stills, and site
card live under `demo/` in max-sixty/leaf-assets (`leaf_dev.leaf_assets`). This
command captures both in isolation, builds the site from the draft assets, then
publishes one asset commit and moves Leaf's exact pin. Host pages are not part of
the captured scene.

    uv run leaf-dev site previews
"""

import io
import os
import shutil
import tempfile
import threading
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

import click
from PIL import Image
from playwright.sync_api import Page

from leaf.pages.hosting import LeafHTTPServer
from leaf.pages.render_check.scheme import collect_page_exceptions
from leaf_dev.browser import Window, headless_shell, load, screenshot, tab
from leaf_dev.commands.site import _build as site_build
from leaf_dev.commands.site._demo import capture_demo
from leaf_dev.example_data import catalog_sources
from leaf_dev.leaf_assets import pinned_assets, publish, stage
from leaf_dev.website import SITE
from leaf_website import server as website_server

WINDOW = Window((1120, 700))
# docs/index.html and docs/examples.html reserve this 8:5 box before a preview loads.
OUTPUT_SIZE = (896, 560)
REQUIRED_FONTS = {
    # The floating panel's field, whose empty placeholder says the page's status.
    ".lf-fp-field .lf-compose-placeholder": ".SF NS",
    ".lf-lede": "Charter",
}


@contextmanager
def serve_examples(site: Path) -> Generator[str]:
    """Host the capture scene through the production route adapter in isolation."""
    # As in the demo recorder, the host's open pages are not part of the scene.
    # Isolate their discovery before serving so `All leaves` cannot change the
    # captured chrome or expose the host's page titles.
    with (
        tempfile.TemporaryDirectory(prefix="leaf-preview-state-") as state_home,
        patch.dict(os.environ, XDG_STATE_HOME=state_home),
    ):
        server = LeafHTTPServer(("127.0.0.1", 0), website_server.site_endpoint(site))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_address[1]}"
        finally:
            server.shutdown()
            thread.join()
            server.server_close()


def require_capture_fonts(page: Page) -> None:
    """Refuse a host whose fallbacks would redefine the checked-in image corpus."""
    session = page.context.new_cdp_session(page)
    try:
        session.send("DOM.enable")
        session.send("CSS.enable")
        document = session.send("DOM.getDocument")["root"]["nodeId"]
        missing = {}
        for selector, required in REQUIRED_FONTS.items():
            # Chrome reports the fonts of a node's own text, and the words may stand
            # in an element inside the one the selector names.
            nodes = session.send(
                "DOM.querySelectorAll",
                {"nodeId": document, "selector": f"{selector}, {selector} *"},
            )["nodeIds"]
            actual = {
                font["familyName"]
                for node in nodes
                for font in session.send(
                    "CSS.getPlatformFontsForNode", {"nodeId": node}
                )["fonts"]
            }
            if required not in actual:
                missing[selector] = {"required": required, "actual": sorted(actual)}
    finally:
        session.detach()
    if missing:
        raise RuntimeError(
            "catalog previews require the macOS Charter and San Francisco fonts; "
            f"rendered fonts were {missing}"
        )


def bootstrap_assets(target: Path) -> Path:
    """Copy the pinned assets, supplying a preview for every route before newly added
    stills exist."""
    shutil.copytree(pinned_assets(), target)
    previews = target / "examples"
    fallback = min(previews.glob("example-*.jpg"))
    for source in catalog_sources():
        preview = previews / f"example-{source.stem}.jpg"
        if not preview.is_file():
            shutil.copy2(fallback, preview)
    return target


@click.command("previews")
def refresh_previews() -> None:
    """Recapture, publish and repin the catalog previews and demo assets."""
    captures: dict[str, bytes] = {}

    with (
        tempfile.TemporaryDirectory(prefix="leaf-preview-site-") as raw_site,
        headless_shell() as browser,
    ):
        staging = Path(raw_site)
        assets = bootstrap_assets(staging / "assets")
        site = staging / "site"
        # `serve_examples` runs this checkout's website adapter, which serves only
        # pages at this checkout's page protocol.
        site_build.publish_pages(
            site, site_build.checkout_leaf(), assets, include_products=False
        )
        with serve_examples(site) as origin, tab(browser, WINDOW) as page:
            errors = []
            collect_page_exceptions(page, errors)
            for source in catalog_sources():
                errors.clear()
                load(page, f"{origin}/examples/{source.stem}/")
                if not captures:
                    require_capture_fonts(page)
                png = screenshot(page)
                image = Image.open(io.BytesIO(png)).convert("RGB")
                image = image.resize(OUTPUT_SIZE, Image.Resampling.LANCZOS)
                target = f"example-{source.stem}.jpg"
                output = io.BytesIO()
                image.save(output, "JPEG", quality=82, optimize=True, progressive=True)
                if errors:
                    raise RuntimeError(
                        f"{source.name}: {'; '.join(map(str, errors[:3]))}"
                    )
                captures[target] = output.getvalue()

    demo_files = capture_demo()

    with tempfile.TemporaryDirectory(prefix="leaf-assets-") as raw:
        checkout = stage({"examples": captures, "demo": demo_files}, Path(raw))
        site_build.build_site(SITE, assets=checkout)
        revision = publish(checkout, "Refresh generated example previews and demo")
        click.echo(f"  max-sixty/leaf-assets@{revision}")
    click.echo(f"✓ {len(catalog_sources())} previews and {len(demo_files)} demo files")
