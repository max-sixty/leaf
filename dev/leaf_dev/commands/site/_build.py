"""Assemble the published site (https://leaf.page/) into .tmp/site.

Every product document under `docs/` is a Leaf source. The build publishes each one as a
complete page directory, alongside the worked examples, with the parts other sources own,
such as the route bar and the catalog's previews and captions, composed in as it is read
(`leaf_dev.docs`). The Worker serves the
build-generated initial projection at the edge, then gives an interacting browser a
private copy through Leaf's canonical Python server. The catalog previews and the
product card come from the max-sixty/leaf-assets revision pinned in `.config/leaf-assets.json`.

The worked examples and developer package galleries become complete Leaf page directories
under examples/<name>/. The same preparation path that serves a local fixture records
each page's selected packages, stamps its authored versions, applies its companion event
log and data, and closes the finished page without claiming it for an agent. A second,
derived tree contains the immutable live shell Cloudflare serves before the canonical
server answers its API requests.

Every `leaf` command a build runs comes from the Leaf its caller hands it. `leaf-dev
site build` hands it an installation prepared from this checkout (`_distribution`)
beside its output, so each page runs the compiled kernel, which the live shell
publishes beside each revision. The website's container image installs the same tree,
so a revision a hosted session writes captures the layer the published revisions were
built from and runs the same runtime. The suite and
`site previews` serve the site with this checkout's adapter, which refuses pages
at another page protocol, so they build with the checkout's own Leaf; the suite's
browser probes also import source modules a compiled kernel no longer has.

A dead link is the failure a static host cannot report, so the build resolves every
local href and src it wrote through the website server's routing and refuses a site
holding one that server would not answer.

The build also writes what a crawler reads: `robots.txt`, a `sitemap.xml` of the clean
routes, and each page's link card. A page's title and description are authored in its
own source, and the build refuses a page missing either. The rest of the card comes from
`site_metadata` in `leaf_website.server` (`worker/`). Each page's card image is named in
the manifest: the demo's `session-card.png` for a product page and the catalog preview
for an example.

TODO(2026-12-06): Decide whether `site build` should emit build-time static HTML / SSR
for `leaf.page` and `docs/` to restore non-JS readability on published URLs.
"""

import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Callable
from functools import partial
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit

from leaf.base.files import latest_revision, list_revisions, revision_path
from leaf.base.schema import (
    BROWSER_DIRS,
    DATA_DIR,
    LAYER_TOP_FILES,
    PAGE_STATE_FILES,
    SESSION_ROUTE_DIRS,
)
from leaf.base.state import kernel_protocol, record_name
from leaf.log.event_log import initialized
from leaf.serving.drafts import DRAFTS
from leaf.source.resource_urls import javascript_imports
from leaf_dev import ROOT, docs
from leaf_dev.arms import run_leaf
from leaf_dev.commands.site._distribution import prepare
from leaf_dev.docs import catalog_preview, media_url, product_route, product_sources
from leaf_dev.example_data import catalog_sources, document_metadata, published_sources
from leaf_dev.leaf_assets import pinned_assets
from leaf_dev.page_fixtures import (
    package_selection_args,
    prepare_page,
    read_fixture,
    source_packages,
)
from leaf_dev.website import asset_site, install_tree, site_lock
from leaf_website import SITE_MANIFEST
from leaf_website.live_shell import write_live_shell
from leaf_website.server import (
    SITE_ORIGIN,
    initial_state,
    published_page,
    site_metadata,
)

BUNDLE_RUNTIME = ROOT / "worker" / "bundle-runtime.mjs"

# The card a link to a product page unfurls into, shot at the 1.91:1 an unfurler draws
# by `leaf_dev.commands.site._demo`, relative to the asset tree. An example names its own
# catalog preview instead.
SOCIAL_CARD = "demo/session-card.png"


class Links(HTMLParser):
    """Every href/src/srcset in a document, in source order."""

    def __init__(self):
        super().__init__()
        self.found: list[str] = []

    def handle_starttag(self, tag, attrs):
        for name, value in attrs:
            if not value:
                continue
            if name in ("href", "src"):
                self.found.append(value)
            elif name == "srcset" and not value.lstrip().startswith("data:"):
                # Exported media is one data URL whose payload contains a comma. It is
                # already self-contained, so do not parse that comma as a candidate
                # boundary. Authored local candidates use the ordinary srcset form.
                self.found += [
                    c.strip().split()[0] for c in value.split(",") if c.strip()
                ]


def local_targets(html: str) -> list[str]:
    """The links a static host has to serve itself: same-origin, and naming a file."""
    parser = Links()
    parser.feed(html)
    targets = []
    for link in parser.found:
        parts = urlsplit(link)
        if parts.scheme or parts.netloc or not parts.path:
            continue  # absolute, protocol-relative, data:, or a bare #fragment
        targets.append(unquote(parts.path))
    return targets


def published_pages(
    out: Path, *, include_products: bool = True
) -> list[tuple[Path, str]]:
    """The page directories and clean public roots the website server projects."""
    product = (
        [
            (product_page(out, source.name), product_route(source).rstrip("/"))
            for source in product_sources()
        ]
        if include_products
        else []
    )
    examples = [
        (page, f"/examples/{page.name}")
        for page in sorted((out / "examples").iterdir())
        if initialized(page)
    ]
    return product + examples


def check_links(out: Path) -> None:
    """Check the delivered documents and modules against the public asset tree.

    Authored paths name captured resources, not files served at the page root. The
    live shell has already addressed them; read those bytes, and map each release
    prefix to its public page directory as the Worker's releaseAssetRoute does.
    The asset tree contains only public files, apart from the private `_leaf`
    namespace the Worker refuses.
    """
    assets = asset_site(out)
    manifest = json.loads((out / SITE_MANIFEST).read_text(encoding="utf-8"))

    def resolves(url: str) -> bool:
        path = unquote(urlsplit(url).path)
        for root, page in manifest["pages"].items():
            if path.startswith(page["assets"] + "/"):
                page_root = root.rstrip("/")
                path = page_root + path.removeprefix(page["assets"])
                route = ((page_root, assets / page_root.lstrip("/")),)
                selected = published_page(route, path)
                if selected is None:
                    return False
                inside = selected[2]
                if inside == "/" or inside == "/api" or inside.startswith("/api/"):
                    return False
                break
        if path == "/_leaf" or "/_leaf/" in path:
            return False
        target = assets / path.lstrip("/")
        if target.is_dir():
            target /= "index.html"
        return target.is_file()

    dead = []
    for page in sorted(assets.rglob("*.html")):
        public_page = "/" + page.relative_to(assets).as_posix()
        for target in local_targets(page.read_text(encoding="utf-8")):
            public_target = urljoin(public_page, target)
            if not resolves(public_target):
                dead.append(f"{public_page} → {target}")
    # A declared widget loads lazily, so no document names its module: its
    # `/widgets/<tag>.js` alias, and any captured module, names what it imports by
    # release address. A layer's own modules import through the page's import map
    # instead, and the layer ships whole, so only release-addressed imports can miss.
    release = f"/_leaf-release/{manifest['release']}/"
    read: set[tuple[int, int]] = set()
    for module in sorted(assets.rglob("*.js")):
        stat = module.stat()
        if (stat.st_dev, stat.st_ino) in read:
            continue  # a layer file linked into every page that selects it
        read.add((stat.st_dev, stat.st_ino))
        public_module = "/" + module.relative_to(assets).as_posix()
        imports = javascript_imports(module.read_bytes(), public_module, [])
        for target in dict.fromkeys(target for _start, _end, target in imports):
            if target.startswith(release) and not resolves(target):
                dead.append(f"{public_module} → {target}")
    # A card image is named in a content attribute rather than an href, so the sweep
    # above never sees it: an unfurled link is the one surface whose broken image
    # nobody browsing the site would notice.
    for route, page in sorted(manifest["pages"].items()):
        if not resolves(page["image"]):
            dead.append(f"{route} → {page['image']} (og:image)")
    if dead:
        sys.exit(
            "the site would publish links that reach nothing:\n  " + "\n  ".join(dead)
        )


def product_page(out: Path, source_name: str) -> Path:
    """The independent page directory behind one product source's public route."""
    return out / "_leaf" / "pages" / Path(source_name).stem


def checkout_leaf() -> Callable:
    """Run `leaf` commands from this checkout, whose pages run its runtime's source
    modules, quiet unless one fails, and then exiting with what it said. They run
    without the builder's harness session (`run_leaf`), which would otherwise sign
    the published version notes."""
    return partial(run_leaf, None, None, check=True, error=SystemExit)


def prepared_leaf(out: Path) -> Callable:
    """Prepare the build's installation afresh, and run `leaf` commands from it."""
    install = install_tree(out)
    shutil.rmtree(install, ignore_errors=True)
    prepare(install)
    return partial(run_leaf, install, None, check=True, error=SystemExit)


def social_images(assets: Path) -> dict[str, str]:
    """The public card image behind each page root.

    Both are named at the page root that publishes the file: the product shot at the
    site root, and an example's preview in the catalog, whose authored markup selects
    those images. These website paths address the publishing page from any link.
    """
    catalog = product_route(docs.DOCS / "examples.html").rstrip("/")
    images = {
        f"{catalog}/{source.stem}": catalog
        + media_url(catalog_preview(assets, source.stem))
        for source in catalog_sources()
    }
    return {"": media_url(assets / SOCIAL_CARD), **images}


def write_crawler_directives(assets: Path, routes: list[str]) -> None:
    """Publish the two files a crawler reads before it reads a page.

    Nothing is disallowed: the version and revision documents a page also publishes
    are settled by their canonical link, and a crawler has to fetch them to read it.

    The content signals are stated rather than left open, because Cloudflare's managed
    robots.txt otherwise supplies `search=yes, ai-train=no` for a zone that says
    nothing, and this site wants to be read by all three.
    """
    (assets / "robots.txt").write_text(
        "User-agent: *\n"
        "Content-Signal: search=yes, ai-input=yes, ai-train=yes\n"
        "Allow: /\n"
        f"\nSitemap: {SITE_ORIGIN}/sitemap.xml\n",
        encoding="utf-8",
    )
    locations = "".join(
        f"  <url><loc>{SITE_ORIGIN}{route.rstrip('/')}/</loc></url>\n"
        for route in routes
    )
    (assets / "sitemap.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        f"{locations}</urlset>\n",
        encoding="utf-8",
    )


def deduplicate_tree(
    root: Path, *, mutable_names: frozenset[str] | set[str] = frozenset()
) -> None:
    """Hard-link identical build outputs without changing their public paths.

    `mutable_names` names files, or directories whose files, a served page rewrites;
    those keep their own inodes."""
    canonical: dict[tuple[int, bytes], Path] = {}
    for path in sorted(
        candidate for candidate in root.rglob("*") if candidate.is_file()
    ):
        if record_name(path.name) in mutable_names or path.parent.name in mutable_names:
            continue
        body = path.read_bytes()
        identity = (len(body), hashlib.sha256(body).digest())
        existing = canonical.setdefault(identity, path)
        if existing == path or existing.samefile(path):
            continue
        path.unlink()
        os.link(existing, path)


def publish_examples(out: Path, run: Callable, *, assets: Path) -> None:
    """Publish worked examples and developer references without product pages."""
    for source in published_sources():
        published = out / "examples" / source.stem
        fixture = read_fixture(source)
        prepare_page(
            published,
            fixture,
            run,
            close=True,
            current_note="As published",
            assets=assets,
        )
        print(f"  {source.stem}")


def publish_pages(out: Path, run: Callable, assets: Path) -> None:
    """Publish product documents with their authored companions.

    The supplied asset tree provides the media their markup selects, including the
    catalog previews their composition names (`leaf_dev.docs`).
    """
    with tempfile.TemporaryDirectory() as tmp:
        template = Path(tmp) / "product-page"
        selection = package_selection_args(source_packages(docs.DOCS / "index.html"))
        run("page", "init", *selection, str(template))
        # Reuse the initialized layer; each document prepares its own authored inputs.
        for source in product_sources():
            target = product_page(out, source.name)
            shutil.copytree(template, target)
            prepare_page(
                target,
                read_fixture(source),
                run,
                initialize=False,
                close=True,
                current_note="As published",
                assets=assets,
            )
            run("page", "check", str(target))
    publish_examples(out, run, assets=assets)


def publish_live_shells(
    out: Path, run: Callable, assets: Path, *, include_products: bool = True
) -> Path:
    """Materialize the public bytes of every private page directory."""
    images = social_images(assets)
    if include_products:
        # This image belongs to website-generated social metadata. Authored images
        # have already been materialized by the shared fixture preparation.
        run(
            "page",
            "media",
            str(product_page(out, "index.html")),
            str(assets / SOCIAL_CARD),
        )
    digest = hashlib.sha256()
    for path in sorted(
        candidate for candidate in out.rglob("*") if candidate.is_file()
    ):
        digest.update(path.relative_to(out).as_posix().encode())
        digest.update(b"\0")
        digest.update(path.read_bytes())
        digest.update(b"\0")
    release = os.environ.get("LEAF_SITE_RELEASE", digest.hexdigest())
    assets = asset_site(out)
    shutil.rmtree(assets, ignore_errors=True)
    assets.mkdir(parents=True)
    # The Worker routes a page's namespace from here rather than from copies of its own.
    manifest = {
        "release": release,
        # The Worker keys a visitor's private record by it, so the record outlives a
        # deploy until the protocol moves (`worker/src/index.ts`).
        "protocol": kernel_protocol(),
        # The Worker keys a page's drafts store by it, so a release reads and replaces
        # only the stores written at its own drafts shape (`worker/src/storage.ts`).
        "drafts_format": DRAFTS.format,
        "routes": {
            "layer": list(BROWSER_DIRS),
            "session": list(SESSION_ROUTE_DIRS),
            "files": list(LAYER_TOP_FILES),
        },
        "pages": {},
    }
    for page_dir, page_root in published_pages(out, include_products=include_products):
        destination = assets / page_root.lstrip("/")
        key = "root" if page_root == "" else page_root.strip("/").replace("/", "--")
        asset_root = f"/_leaf-release/{release}/{key}"
        kind = "example" if page_root.startswith("/examples/") else "product"
        states = {}
        current = latest_revision(page_dir)
        for revision in list_revisions(page_dir):
            state_path = f"/_leaf/state/{key}--r{revision}.json"
            state = initial_state(page_dir, page_root, release, revision)
            state_file = assets / state_path.lstrip("/")
            state_file.parent.mkdir(parents=True, exist_ok=True)
            state_file.write_text(
                json.dumps(state, ensure_ascii=False), encoding="utf-8"
            )
            states[str(revision)] = state_path
        state_path = states[str(current)]
        state = initial_state(page_dir, page_root, release)
        title, description = document_metadata(page_dir / "index.html")
        entry = {
            "directory": page_dir.relative_to(out).as_posix(),
            "assets": asset_root,
            "kind": kind,
            "layer": state["layer"]["generation"],
            "state": state_path,
            "states": states,
            # The revision files published beside this release's runtime, which a
            # visitor's record may hold beside revisions an earlier release published.
            "revisions": [
                revision_path(page_dir, revision).stem
                for revision in list_revisions(page_dir)
            ],
            "title": title,
            "description": description,
            "image": images.get(page_root, images[""]),
        }
        manifest["pages"][page_root or "/"] = entry
        write_live_shell(
            page_dir,
            destination,
            page_root=page_root,
            release_id=release,
            asset_root=asset_root,
            head=site_metadata(page_root, entry),
        )
    write_crawler_directives(assets, sorted(manifest["pages"]))
    manifest_text = json.dumps(manifest, indent=2, sort_keys=True) + "\n"
    for tree in (out, assets):
        (tree / SITE_MANIFEST).parent.mkdir(parents=True, exist_ok=True)
        (tree / SITE_MANIFEST).write_text(manifest_text, encoding="utf-8")
    deduplicate_tree(assets)
    deduplicate_tree(
        out,
        mutable_names={"index.html", DATA_DIR, *PAGE_STATE_FILES},
    )
    return assets


def build_examples(out: Path, run: Callable, *, assets: Path) -> None:
    """Build only the public example routes used to record catalog previews."""
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    publish_examples(out, run, assets=assets)
    publish_live_shells(out, run, assets, include_products=False)


def build(out: Path, run: Callable, *, assets: Path | None = None) -> None:
    """Build one site from the pinned assets, or from a draft asset tree."""
    assets = assets or pinned_assets()
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    publish_pages(out, run, assets)
    publish_live_shells(out, run, assets)
    check_links(out)


def bundle_published_runtime(out: Path) -> None:
    """Collapse the public static module graph after its routes have been scoped."""
    done = subprocess.run(
        ["node", str(BUNDLE_RUNTIME), str(asset_site(out))],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    if done.returncode:
        sys.exit(f"website runtime bundle failed:\n{done.stdout}{done.stderr}")
    deduplicate_tree(asset_site(out))


def build_site(out: Path, assets: Path | None = None) -> None:
    """Build the site into `out` from a freshly prepared installation and bundle its
    published runtime, holding the lock a reader of `out` takes (`site_lock`)."""
    from leaf.base.state import flocked

    out.parent.mkdir(parents=True, exist_ok=True)
    # One destination is one publication; independent builds use separate outputs.
    with flocked(site_lock(out)):
        build(out, prepared_leaf(out), assets=assets)
        bundle_published_runtime(out)
