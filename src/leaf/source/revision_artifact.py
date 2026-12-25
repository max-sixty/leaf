"""What each revision of a page holds, where the page keeps it, and its one held reading.

A capture follows the resources each captured file names, as its readers find them
(`resource_urls.authored_imports`, `styles.read_css`), and admits only what
the page owns and the layer's public entry points (`resource_urls.resolve_dependency`).
Neither the layer nor the runtime is captured: the Leaf delivering a revision supplies
both (`runtime_selection`), the layer composed from the selection the manifest names, so
the public entry points are addresses a capture names but never holds. Capturing `page/`
whole lets page code fetch any of its files (`page_files`).

`revisions/` holds each captured file once, under the digest of its bytes, and each
revision's manifest, which gives the digest of its document and of the file at every
path, with the packages the page selected. Every reader finds a revision by the event
that put it live (`files.revision_event`), whose `activation` names the manifest.
`store_artifact` makes the files durable before that event is appended
(`revision_activation`), and nothing changes or removes one, so a revision the log holds
is whole and stays as its author wrote it. A capture whose event never came leaves files
nothing names.

Every reader of a stored revision takes `read_revision`: one held reading per
revision and layer, owning its manifest, captured vocabulary, parsed document, and
passage readings. The vocabulary is the declarations the revision captured over the
layer its manifest selects, which the reading Leaf composes (`revision_vocabulary`),
so a package installed anew under a running server replaces the reading
(`RevisionReading`).
`read_artifact` holds immutable resource files without loading their bodies; delivery
parses the document it rewrites for serving, which is other text. Each is kept in the
memory of the page it was read from, for as long as the process keeps that page
(`page_memory`).
"""

import hashlib
import json
import mimetypes
import os
import posixpath
import re
import threading
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from functools import cache, cached_property, lru_cache, partial
from pathlib import Path, PurePosixPath
from types import MappingProxyType
from urllib.parse import unquote, urlsplit

from leaf.base.files import (
    file_stamp,
    latest_revision,
    revision_event,
    revision_name,
)
from leaf.base.findings import Finding, note
from leaf.base.locations import location_is_within, path_location
from leaf.base.page_memory import Slot, Stamped, memo, once
from leaf.base.refusals import PageUnreadable
from leaf.base.schema import (
    CONTENT_TYPES,
    LAYER_FILE,
    MEDIA_DIR,
    PACKAGES_DIR,
    REVISIONS_DIR,
    SERVED_PATH,
)
from leaf.base.state import fsync_parents, replace_bytes
from leaf.source.capture_refusals import ArtifactError, artifact_error, capture_finding
from leaf.source.layer import (
    LayerVocabulary,
    layer_vocabulary,
    layer_widgets,
    selected_layer,
    selected_vocabulary,
)
from leaf.source.page_inputs import page_stamps
from leaf.source.passages import enclosing_ids
from leaf.source.reading import SourceReading
from leaf.source.registry.contract import MODULES, RegistryError, is_element_name
from leaf.source.registry.page import PAGE_WIDGETS, compose_page_registry
from leaf.source.resource_urls import (
    PUBLIC_MODULES,
    authored_imports,
    dependency_reference,
    javascript_imports,
    resolve_dependency,
)
from leaf.source.structure import (
    SourceDocument,
    annotation_mode,
    delivered_sheets,
    is_plain_text_script_attrs,
    links_with_rel,
    script_kind,
    splice,
)
from leaf.source.styles import CssReading, css_drops, read_css

# The page's own declarations, which a revision captures beside its modules; the
# layer they compose over is the reading Leaf's.
PAGE_DECLARATIONS = "/page/registry.json"


_RESOURCE_TYPES = {
    **CONTENT_TYPES,
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
}
# The standard library's own table, without the host's mime.types files, so a capture's
# manifest names the same types on every machine.
_STANDARD_TYPES = mimetypes.MimeTypes(filenames=())


def resource_type(path: str) -> str:
    """The MIME type a captured file is served with, by its suffix.

    Leaf's own table decides what the runtime and capture read as a module, stylesheet
    or media, and the standard library's names the rest, such as CSV, text and wasm,
    so page code fetches any page file with its usual type. A suffix neither knows
    is served as bytes."""
    suffix = PurePosixPath(path).suffix.lower()
    return (
        _RESOURCE_TYPES.get(suffix)
        or _STANDARD_TYPES.types_map[True].get(suffix)
        or "application/octet-stream"
    )


def _collect(refused: list[Finding], read, *args, **kwargs):
    """`read(*args, **kwargs)`, or None with what it refused added to `refused`, so a
    capture goes on to the next reference and refuses once with every finding. What
    depended on the refused read, such as the imports of a file that can't be read,
    is skipped rather than reported again."""
    try:
        return read(*args, **kwargs)
    except ArtifactError as error:
        refused.extend(error.findings)
        return None


def _digest(data: bytes) -> str:
    return "sha256:" + hashlib.sha256(data).hexdigest()


def _json(value) -> bytes:
    return json.dumps(value, separators=(",", ":")).encode("utf-8")


def _canonical_json(value) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode("utf-8")


@dataclass(frozen=True)
class Resource:
    """Exact bytes or an immutable backing file, read only when a consumer needs them.

    Captured files belong to the revision; callers never replace them with a
    mutable page path. A full read is explicit in `data`; HTTP passes backing files
    directly to Starlette for streaming and byte ranges.
    """

    content: bytes | Path
    mime: str
    # The reading of a stylesheet Leaf composed, whose text `content` is.
    composed: CssReading | None = None

    @property
    def data(self) -> bytes:
        return (
            self.content
            if isinstance(self.content, bytes)
            else self.content.read_bytes()
        )

    @property
    def css(self) -> CssReading:
        """The reading of a stylesheet, which delivery and export re-address."""
        return self.composed or read_css(self.data.decode("utf-8"))

    @property
    def size(self) -> int:
        """The byte count without reading a captured file."""
        if isinstance(self.content, bytes):
            return len(self.content)
        return self.content.stat().st_size

    @property
    def digest(self) -> str:
        return _digest(self.data)


# Compared and hashed by identity, so a kept reading can be keyed by the artifact
# it was made from (`runtime_selection.executing`).
@dataclass(frozen=True, eq=False)
class RevisionArtifact:
    html: bytes
    resources: Mapping[str, Resource]
    manifest: bytes
    # The page whose package copies the manifest's layer names (`vendoring`).
    page_dir: Path

    @cached_property
    def digest(self) -> str:
        return _digest(self.manifest)

    @cached_property
    def registry(self) -> dict:
        """The vocabulary this Leaf reads the revision in: its own declarations over
        the layer its manifest selects (`revision_vocabulary`)."""
        declarations = self.resources.get(PAGE_DECLARATIONS)
        return revision_vocabulary(
            json.loads(self.manifest),
            declarations.data if declarations is not None else None,
            self.page_dir,
        )

    @cached_property
    def marks(self) -> dict[str, str]:
        """What a document adds to the address of each file it draws from `page/`
        (`DeliveryAddress`), so that an open page loads the file again once it draws
        something else: a digest of its bytes, and for a preview, of those of every file
        it names, and they name. Scripts and stylesheets have none: a changed script
        reloads the page, and each revision links its stylesheets anew."""
        held = {
            path: digest
            for path, digest in json.loads(self.manifest)["resources"].items()
            if path.startswith("/page/")
        }

        @cache
        def named(path: str) -> set[str]:
            if resource_type(path) not in _NAMING_TYPES:
                return set()
            text = self.resources[path].data.decode("utf-8", "replace")
            folder = posixpath.dirname(path)
            return held.keys() & {
                posixpath.normpath(posixpath.join(folder, unquote(name)))
                for name in set(_NAME.findall(text))
            }

        def mark(path: str) -> str:
            drawn = [path]
            if resource_type(path) == "text/html":
                for at in drawn:
                    drawn.extend(named(at).difference(drawn))
            return _digest(_canonical_json({at: held[at] for at in drawn}))[7:19]

        return {
            path: mark(path)
            for path in held
            if resource_type(path) not in {"application/javascript", "text/css"}
        }

    @cached_property
    def widget_aliases(self) -> dict[str, str]:
        """The modules HTTP, publication and export serve for this vocabulary."""
        return {
            f"/widgets/{tag}.js": "/" + path
            for tag, path in self.registry[MODULES].items()
        }

    @cached_property
    def executable(self) -> str:
        """What an open document can't take on in place (`executable_identity`)."""
        return executable_identity(
            SourceDocument(self.html.decode("utf-8")), json.loads(self.manifest)
        )


# The files whose text names the others they draw with, and what may be a name there.
_NAMING_TYPES = {"text/html", "text/css", "image/svg+xml", "application/javascript"}
_NAME = re.compile(r"""[^\s"'`(),;=<>?#&\\]+""")


# What an element or a stylesheet draws from a file, so its new bytes reach an open page
# by its address (`RevisionArtifact.marks`). Only a script reads any other type.
_DRAWN_TYPES = (
    "text/html",
    "text/css",
    "image/",
    "audio/",
    "video/",
    "font/",
    "application/pdf",
)


def document_drops(document: SourceDocument) -> list[Finding]:
    """`css_drops` for every sheet delivery rewrites in `document`
    (`structure.delivered_sheets`), less those the capture refuses for a syntax error,
    whose later rules the parser misreads."""
    return [
        finding
        for css, sheet, declarations in delivered_sheets(document)
        if not read_css(css, declarations).broken
        for finding in css_drops(css, sheet, declarations)
    ]


def unanswered_media(refs, page_dir: Path) -> list[Finding]:
    """Every `/media/…` reference the page will not answer: one whose name the server
    never serves (`schema.MEDIA_DIGEST`), whatever the directory holds under it, and
    one the directory has not got."""
    errors = []
    for ref in sorted(refs):
        path = urlsplit(ref).path
        if not SERVED_PATH.fullmatch(path):
            errors.append(Finding("unserved-media", values={"ref": ref}))
        elif not (page_dir / path.lstrip("/")).is_file():
            errors.append(Finding("missing-media", values={"ref": ref}))
    return errors


def uncaptured_errors(document: SourceDocument, page_dir: Path) -> list[Finding]:
    """What a capture would refuse in markup no capture reads, such as a message's,
    which the log carries: what delivery's reader can't read in the stylesheets it
    writes (`styles.css_syntax`), and each `/media/` file the page won't answer
    (`unanswered_media`), in an attribute or a stylesheet. Its stylesheets are every one
    delivery rewrites (`structure.delivered_sheets`), its samples' included; a sample
    child's attributes its own reading names
    (`authored_checks.documents.uncaptured_sample_errors`). A page's own markup the
    capture reads (`_capture_artifact`)."""
    refused = []
    media = set(document.authoring.media_refs)
    for css, sheet, declarations in delivered_sheets(document):
        reading = read_css(css, declarations)
        refused.extend(reading.errors(sheet))
        for specifier in reading.references:
            path = _collect(refused, resolve_dependency, specifier, "/index.html")
            if path is not None and path.startswith("/media/"):
                media.add(path)
    return [*refused, *unanswered_media(media, page_dir)]


def _path_stamp(path: Path) -> tuple:
    """Identify a directory entry and the file it currently resolves to: where a
    symlink points decides whether a dependency escapes its directory, and the
    stamp of what it resolves to decides the bytes captured."""
    try:
        link = path.readlink()
    except OSError:  # not a symlink, or no longer there
        link = None
    return (link, file_stamp(path))


# The page's trees a capture may read a dependency from (`capture_local_resource`).
CAPTURED_TREES = ("page", MEDIA_DIR)


def revision_written(page_dir: Path) -> int:
    """When a file a revision is built from was last written, in nanoseconds since the
    epoch: the document, the layer it selects with the page's package copies, and the
    trees a capture reads. A data update, for one, moves the page's source
    (`page_inputs.source_readings`) but makes no new revision. It reads the stamps the
    page's readings take (`page_inputs.page_stamps`)."""
    inputs = {"index.html", LAYER_FILE, PACKAGES_DIR, *CAPTURED_TREES}
    return max(
        (
            stamp[1]
            for name, stamp in page_stamps(page_dir)
            if isinstance(stamp, tuple) and name.split("/", 1)[0] in inputs
        ),
        default=0,
    )


def _capture_input_stamps(page_dir: Path) -> tuple[tuple[str, tuple], ...]:
    """Name every mutable filesystem input from which a capture may read."""
    paths = []
    for name in CAPTURED_TREES:
        root = page_dir / name
        paths.append(root)
        if root.is_dir() and not root.is_symlink():
            paths.extend(root.rglob("*"))
    return tuple(
        (path.relative_to(page_dir).as_posix(), _path_stamp(path))
        for path in sorted(set(paths))
    )


def capture_artifact(
    page_dir: Path,
    document: SourceDocument,
    registry: dict,
    *,
    read_resource: Callable[[str], Resource] | None = None,
) -> RevisionArtifact:
    """Capture the candidate's complete inputs without executing authored code.

    The page keeps its last capture while every input is the same: the document's
    bytes, the vocabulary and declarations, and the stamp of every mutable file a
    capture may read. A capture that must be built is built from the caller's own
    document, which the check that asks has already parsed.

    A fixture builder may supply a resource reader that materializes missing media
    before reading it through `capture_local_resource`. That reader uses this same
    dependency discovery, including samples and transitive CSS and script inputs.
    Its inputs may live outside the page, so captures with a supplied reader are
    not cached by page-local stamps.
    """
    page_dir = page_dir.absolute()
    build = partial(
        _capture_artifact,
        page_dir,
        document,
        registry,
        read_resource=read_resource or partial(capture_local_resource, page_dir),
    )
    if read_resource is not None:
        return build()
    key = (
        document.data,
        _json(registry),
        _capture_input_stamps(page_dir),
    )
    return memo(page_dir, _Capture).get(key, build)


class _Capture(Slot):
    """A page's last capture, by every input it was built from."""


def capture_local_resource(page_dir: Path, path: str) -> Resource:
    """Freeze one resolved page-local resource with the shared containment gate.

    Authored dependency capture and declared external-data media capture both
    read exact bytes here. Callers own URL admission before supplying a path. A file
    under `page/` or `media/` whose real path leaves its directory is refused, so a
    symlink never puts a file from elsewhere on the machine into a revision, and from
    there into a published site or an export. A `/media/` path the page won't answer
    is refused in the words the message door uses (`unanswered_media`), wherever the
    page names it: an attribute, a stylesheet or its data.
    """
    source = page_dir / path.removeprefix("/")
    root = page_dir / ("page" if path.startswith("/page/") else "media")
    if path.startswith(("/page/", "/media/")) and (
        not root.resolve().is_relative_to(page_dir.resolve())
        or not source.resolve().is_relative_to(root.resolve())
    ):
        raise artifact_error("dependency-symlink", path)
    if path.startswith("/media/") and (
        unanswered := unanswered_media([path], page_dir)
    ):
        raise ArtifactError(unanswered)
    try:
        data = source.read_bytes()
    except OSError as error:
        raise artifact_error(
            "dependency-unreadable", path, error=error.strerror
        ) from error
    return Resource(data, resource_type(path))


def page_files(page_dir: Path) -> list[str]:
    """Every file under the page's `page/`, by its logical path, as a revision holds it.

    A revision holds the whole directory, as an ordinary site serves its files, so page
    code can fetch any of them by a URL it computes at run time; content addressing
    lets an unchanged file cost a revision nothing. Hidden entries, such as an
    editor's swap file or Finder's `.DS_Store`, are left out, as static hosts leave
    them, so they never make a revision; a literal reference still captures one. A
    symlinked directory is not descended: a file reached through it is captured by
    its own path, or refused by `capture_local_resource` if it lies outside."""
    root = page_dir / "page"
    files = []
    for directory, subdirectories, names in os.walk(root):
        subdirectories[:] = [
            name for name in subdirectories if not name.startswith(".")
        ]
        relative = Path(directory).relative_to(root)
        files.extend(
            "/" + (Path("page") / relative / name).as_posix()
            for name in names
            if not name.startswith(".")
        )
    return sorted(files)


def resource_dependencies(
    path: str,
    data: bytes,
    mime: str,
    refused: list[Finding] | None = None,
) -> tuple[str, ...]:
    """The local dependencies of an authored module or stylesheet, collecting each
    reference it refuses as `authored_imports` does."""
    problems = []
    edges = []
    if mime == "application/javascript" and path.startswith("/page/"):
        edges.extend(target for _, _, target in authored_imports(data, path, problems))
    elif mime == "text/css" and path.startswith("/page/"):
        try:
            reading = read_css(data.decode("utf-8"))
        except UnicodeDecodeError:
            problems.append(capture_finding("css-not-utf8", path))
        else:
            problems.extend(reading.errors(path))
            for specifier in reading.references:
                edges.append(_collect(problems, resolve_dependency, specifier, path))
    if refused is not None:
        refused.extend(problems)
    elif problems:
        raise ArtifactError(problems)
    return tuple(dict.fromkeys(edge for edge in edges if edge is not None))


class _ResourceCapture:
    """One capture's resource graph, including cycles and arbitrarily deep imports.

    Record a resource before following its edges, so each path is read once. The
    explicit worklist keeps graph depth independent of Python's call stack. A public
    entry point or `/widgets/` module an authored module imports is served by the
    delivering Leaf (either from the layer or through a widget alias to a captured
    `/page/widgets/` file), so capture skips it.

    A path is visited once whether or not it could be captured, and what a capture
    refuses goes to `refused`: a file that can't be read is not followed, and a
    refused reference is not followed.
    """

    def __init__(self, read_resource: Callable[[str], Resource]) -> None:
        self.read_resource = read_resource
        self.resources: dict[str, Resource] = {}
        self.visited: set[str] = set()
        self.refused: list[Finding] = []

    def add(self, path: str) -> None:
        pending = [path]
        while pending:
            path = pending.pop()
            if (
                path in self.visited
                or path in PUBLIC_MODULES
                or path.startswith("/widgets/")
            ):
                continue
            self.visited.add(path)
            resource = _collect(self.refused, self.read_resource, path)
            if resource is None:
                continue
            data = resource.data
            self.resources[path] = Resource(data, resource.mime)
            edges = resource_dependencies(path, data, resource.mime, self.refused)
            pending.extend(reversed(edges))


def _layer_files(registry: dict, page_dir: Path) -> Mapping[str, bytes]:
    """The files of the layer `registry`'s `$layer` selects, which the delivering Leaf
    serves beside the revision (`runtime_selection.executing`): a document may name
    one, such as the layer's icon, without the revision capturing it."""
    layer = registry.get("$layer")
    return selected_layer(layer, page_dir).files if layer else {}


def script_modules(document: SourceDocument, refused: list[Finding]) -> list[str]:
    """The local modules and scripts `document`'s own script elements name: each `src`,
    and each import an inline one writes. A reference no capture admits is added to
    `refused`."""
    named = []
    for script in document.authoring.inline_scripts:
        if script_kind(script["attrs"]) in {"module", "classic"}:
            named.extend(
                target
                for _, _, target in authored_imports(
                    script["body"].encode("utf-8"), "/index.html", refused
                )
            )
    for script in document.authoring.external_scripts:
        if script_kind(script["attrs"]) in {"module", "classic"}:
            named.append(
                _collect(
                    refused,
                    resolve_dependency,
                    script["attrs"]["src"],
                    "/index.html",
                    module=True,
                )
            )
    return [path for path in named if path is not None]


def _capture_artifact(
    page_dir: Path,
    document: SourceDocument,
    registry: dict,
    *,
    read_resource: Callable[[str], Resource],
) -> RevisionArtifact:
    """Build a capture after its public wrapper has identified every input."""
    capture = _ResourceCapture(read_resource)
    resources = capture.resources
    refused = capture.refused
    admit = partial(_collect, refused)

    # Capture even a widget reached through a linked directory, which page_files
    # does not descend.
    for path in registry.get(MODULES, {}).values():
        if path.startswith("page/"):
            capture.add("/" + path)

    entries = []
    documents = [document]
    for authored in documents:
        documents.extend(sample["document"] for sample in authored.samples)
        entries.extend(script_modules(authored, refused))
        # `resource_refs` captures a stylesheet's file, as it does every link's, and may
        # name one the layer serves. The theme is delivery's to link, so a stylesheet
        # must be a CSS file of the page's own.
        for link in links_with_rel(authored.authoring.links, "stylesheet"):
            path = admit(
                resolve_dependency, link["attrs"].get("href", ""), "/index.html"
            )
            if path is not None and Path(path).suffix != ".css":
                refused.append(capture_finding("stylesheet-type", path))
        for specifier in authored.authoring.resource_refs:
            reference = admit(dependency_reference, specifier, "/index.html")
            if reference is None or reference[0] in resources:
                continue
            if not reference[0].startswith(("/page/", "/media/")) and (
                reference[0] in _layer_files(registry, page_dir)
            ):
                continue
            entries.append(admit(resolve_dependency, specifier, "/index.html"))
    # Every sheet delivery rewrites, which a template's or a shadow root's contents
    # hold as well as the document, so a sample's are among its page's.
    for css, sheet, declarations in delivered_sheets(document):
        reading = read_css(css, declarations)
        refused.extend(reading.errors(sheet))
        for specifier in reading.references:
            entries.append(admit(resolve_dependency, specifier, "/index.html"))
    for entry in entries:
        if entry is not None:
            capture.add(entry)
    # The rest of `page/` after what the document names, so findings name the files
    # the author wrote a reference to before those nothing names.
    for path in page_files(page_dir):
        capture.add(path)
    if refused:
        # A sample repeats its page's references, and a document may repeat one:
        # each problem is reported once.
        raise ArtifactError(list(dict.fromkeys(refused)))

    layer = registry.get("$layer", {})
    # What the author wrote and selected, and nothing a Leaf works out from it, such as
    # a type or `executable_identity`: a page is often read by two Leaf versions at
    # once, as a server keeps the Leaf it started with while the agent's commands run a
    # newer one, and a fact they work out differently would have each put the other's
    # revision live again as its own.
    manifest = _canonical_json(
        {
            "html": document.digest,
            "layer": {"packages": layer["packages"]} if "packages" in layer else {},
            "resources": {
                path: resource.digest for path, resource in resources.items()
            },
        }
    )
    return RevisionArtifact(
        document.data, MappingProxyType(resources), manifest, page_dir
    )


def executable_identity(document: SourceDocument, manifest: dict) -> str:
    """Which of a revision's inputs an open document cannot take on in place, as one
    digest. A module graph is evaluated once per document and a custom element is
    defined once, so new bytes behind either need a new document. So do new bytes in a
    file a page's script reads, such as JSON or CSV, since nothing tells the script to
    read it again. Stylesheets, media, prose, and markup are absent because an open
    document can be given all of them, and a revision that only edits those should keep
    the user's document.

    A script counts with its patch region: head scripts stay installed while authored
    body content is patched. Moving one between head and body reloads, so a retained
    script cannot run beside an arriving copy of itself, and moving one within the body
    without changing the scripts' order does not.

    What an open document runs under comes from the serving Leaf instead: a change to
    its runtime or a bundled package reaches the tab as a server that refuses it
    (`runtime_selection`), and a package installed or copied anew as a server that
    answers in another layer identity (`layer.layer_identity`), which a tab compares
    with its own (`runtime/transport/server-client.js`)."""
    resources = manifest["resources"]
    scripted = any(
        script_kind(script["attrs"]) in {"module", "classic"}
        for script in [
            *document.authoring.inline_scripts,
            *document.authoring.external_scripts,
        ]
    )
    return _digest(
        _canonical_json(
            {
                "packages": manifest["layer"].get("packages"),
                "annotations": annotation_mode(document),
                "page_declarations": resources.get(PAGE_DECLARATIONS),
                "modules": {
                    path: digest
                    for path, digest in resources.items()
                    if resource_type(path) == "application/javascript"
                    or (
                        scripted
                        and path.startswith("/page/")
                        and not resource_type(path).startswith(_DRAWN_TYPES)
                    )
                },
                # Every script element, whole and in document order: its attributes
                # and place decide whether and when it runs, a data block's body is
                # read at boot, and a src no capture holds, such as a CDN library's,
                # is named only here. A widget's inline `<script type="text/plain">`
                # body is markup like `<pre>` (normalized to `<pre>` at delivery), so
                # editing it patches in place without reloading the document; checking
                # the parent's tag name keeps this independent of the reading Leaf's
                # registry.
                "scripts": [
                    {
                        "attrs": script["attrs"],
                        "patch_region": script["patch_region"],
                        "body": _digest(script.get("body", "").encode("utf-8")),
                    }
                    for script in sorted(
                        [
                            *document.authoring.inline_scripts,
                            *document.authoring.external_scripts,
                        ],
                        key=lambda script: script["position"],
                    )
                    if not (
                        is_plain_text_script_attrs(script["attrs"])
                        and is_element_name(script["parent"] or "")
                    )
                ],
            }
        )
    )


def artifact_name(revision: int, artifact: RevisionArtifact) -> str:
    return f"r{revision}-{artifact.digest.removeprefix('sha256:')[:16]}"


def _stored(page_dir: Path, digest: str, path: str) -> Path:
    """Where the page keeps the bytes a revision holds at `path`: named by their
    digest, with the suffix a program opens the file by."""
    suffix = PurePosixPath(path).suffix.lower()
    return page_dir / REVISIONS_DIR / (digest.removeprefix("sha256:") + suffix)


def manifest_path(page_dir: Path, name: str) -> Path:
    """Where the page keeps the manifest of the revision named `name`."""
    return page_dir / REVISIONS_DIR / (name.partition("-")[2] + ".json")


def _refuse_outside(page_dir: Path, name: str, files) -> None:
    """Refuse a page whose revision `name` reaches any of `files` outside its
    `revisions/`, by what the log or a manifest names or through a symlink, since the
    page's directory may have been edited by hand."""
    root = path_location(page_dir / REVISIONS_DIR)
    for file in files:
        if not location_is_within(path_location(file), root):
            raise PageUnreadable(
                f"{name}, a revision its log names, holds {file}, which leads out of"
                f" its `{REVISIONS_DIR}/`",
                page_dir,
            )


def _read_stored(page_dir: Path, name: str, path: Path) -> bytes:
    """What the revision the log names `name` holds in the file `path`. A page without
    it, as one copied without its `revisions/`, is unreadable rather than gone, which is
    how a reader of all a session's pages takes a missing file
    (`transaction.reading_page`)."""
    _refuse_outside(page_dir, name, [path])
    try:
        return path.read_bytes()
    except FileNotFoundError as error:
        raise PageUnreadable(
            f"it lacks the files of {name}, a revision its log names", page_dir
        ) from error


def store_artifact(page_dir: Path, name: str, artifact: RevisionArtifact) -> None:
    """Make the files of the revision `name` (`artifact_name`) durable, writing those
    the page doesn't hold yet, and its manifest, whose write also syncs the entries of
    any an interrupted activation left."""
    directory = page_dir / REVISIONS_DIR
    if not directory.exists():
        directory.mkdir()
        fsync_parents([directory])
    held = {
        _stored(page_dir, _digest(artifact.html), "index.html"): artifact.html,
        **{
            _stored(page_dir, resource.digest, path): resource.data
            for path, resource in artifact.resources.items()
        },
    }
    replace_bytes(
        [
            *((path, data, False) for path, data in held.items() if not path.exists()),
            (manifest_path(page_dir, name), artifact.manifest, False),
        ]
    )


def revision_path(page_dir: Path, revision: int) -> Path:
    """The file holding the document a revision's author wrote."""
    return read_revision(page_dir, revision).path


def read_artifact(page_dir: Path, revision: int) -> RevisionArtifact:
    """Read exact captured inputs, never substituting a mutable page file.

    The page keeps the last few descriptors (`_Artifacts`) by name alone: a name
    carries its manifest's digest, so it means one revision for good, and a server
    answering a page's few hundred resource requests reads none of its files again."""
    name = revision_name(page_dir, revision)
    return memo(page_dir, _Artifacts).read(page_dir.absolute(), name)


class _Artifacts:
    """The four revisions of this page read most recently. A tab can keep showing an
    earlier revision while an activation reads the whole history."""

    def __init__(self) -> None:
        self.read = lru_cache(maxsize=4)(_materialize)


class RevisionReading(SourceReading):
    """One stored revision, read once for every caller its page's memory serves.

    A revision's files never change, so everything read from it — the manifest, the
    captured vocabulary, the parsed document, and the passage readings `SourceReading`
    derives under that vocabulary — is one fact per revision and layer, held here under
    the revision's name and, once a reading needs the vocabulary, the layer vocabulary
    the revision's selection resolved to (`layer`). A package the selection names
    installed anew, or a copy `page init` replaced, resolves it to another vocabulary,
    and `read_revision` then replaces the whole reading. Each piece is read on first
    use, and no selection is resolved for a caller that asks for no vocabulary. The
    source bytes are not kept beside the parse: the document holds its own
    (`SourceDocument.data`).

    Each artifact can retain the composition that executes it. Publishing a page
    to leaf.page reads every revision, so `read_artifact` holds artifacts under a
    separate, small bound. This reading needs only the manifest for its `digest`.

    `document` and `registry` are what `SourceReading` reads: here they are read from
    the revision on first use rather than handed in, so this reading does not run
    that initializer.
    """

    def __init__(
        self, page_dir: Path, event: dict, adopted: SourceReading | None = None
    ):
        # The page this revision belongs to, whose memory holds its readings.
        self.page_dir = page_dir
        self.name: str = event["activation"]
        self.activated_at: str = event["ts"]
        if adopted is not None:
            # A revision written from a checked candidate is that candidate: its
            # document is the captured bytes, and its vocabulary the one captured.
            # So it takes the candidate's reading, with whatever words and passages
            # the check already read, rather than parsing and walking them again.
            vars(self).update(vars(adopted))
            # Its vocabulary is the one the check composed, over the layer the
            # selection resolves to as it activates.
            vars(self)["layer"] = self._resolved()

    @cached_property
    def layer(self) -> LayerVocabulary | None:
        """The layer vocabulary `registry` is composed over, resolved once a reading
        needs it, or None where the selection no longer resolves, which leaves the
        document readable and the registry refused as the selection is."""
        return self._resolved()

    def _resolved(self) -> LayerVocabulary | None:
        """The vocabulary the revision's selection resolves to now
        (`layer.selected_vocabulary`), or None where it no longer resolves."""
        try:
            return selected_vocabulary(self.manifest["layer"], self.page_dir)
        except RegistryError:
            return None

    def outlived(self) -> bool:
        """Whether a reading of the vocabulary was taken here (`layer`) and the
        revision's selection now resolves to another."""
        if "layer" not in vars(self):
            return False
        layer = self._resolved()
        return layer is not None and layer is not self.layer

    @property
    def path(self) -> Path:
        """The file holding the document the author wrote."""
        return _stored(self.page_dir, self.manifest["html"], "index.html")

    def _read(self, path: Path) -> bytes:
        return _read_stored(self.page_dir, self.name, path)

    def _declarations(self) -> bytes | None:
        """The page declarations this revision captured, if it captured any."""
        digest = self.manifest["resources"].get(PAGE_DECLARATIONS)
        return (
            self._read(_stored(self.page_dir, digest, PAGE_DECLARATIONS))
            if digest is not None
            else None
        )

    @cached_property
    def executable(self) -> str:
        """`RevisionArtifact.executable`, over the document parsed here."""
        return executable_identity(self.document, self.manifest)

    @cached_property
    def document(self) -> SourceDocument:
        # Bytes, not text: universal newlines would turn CRLF into LF, and
        # `document.data` must be the captured bytes the digest and the
        # unchanged-source check compare.
        # Set before the hold, which charges a reading by whether its document is
        # set, so a concurrent `read_revision` of this one holds it charged too.
        document = vars(self)["document"] = SourceDocument(
            self._read(self.path).decode("utf-8")
        )
        memo(self.page_dir, _Readings).hold(self)
        return document

    @cached_property
    def registry(self) -> dict:
        """The vocabulary this Leaf reads the revision in, over `layer`, shared
        read-only with every revision of the page that selects the same layer and
        declares the same (`revision_vocabulary`)."""
        return self._composition[0]

    @cached_property
    def inputs(self) -> tuple[dict, dict]:
        """The layer vocabulary and page declarations `registry` composes, as
        `page.compose_page_registry` takes a composition already validated. They are
        the ones that composition read, so a package installed since pairs with
        nothing it wasn't validated over."""
        return self._composition[1]

    @cached_property
    def _composition(self) -> tuple[dict, tuple[dict, dict]]:
        return _revision_composition(
            self.manifest, self._declarations(), self.page_dir, self.layer
        )

    def under(self, registry: dict) -> SourceReading:
        """This revision's document read under `registry`: this held reading where
        that is the captured vocabulary itself, else a reading of its own. A caller
        reading the active revision under the active vocabulary holds the same
        object (`vocabulary.page_vocabulary`), so it shares these readings."""
        if registry is self.registry:
            return self
        return SourceReading(self.document, registry)

    @cached_property
    def enclosing(self) -> dict:
        """Where every id sits, read with no vocabulary (`enclosing_ids`): the answer
        for a caller that must not depend on the captured registry, such as a
        delivery or the Stop hook's thread fold."""
        return enclosing_ids(self.document)

    @cached_property
    def manifest_bytes(self) -> bytes:
        return self._read(manifest_path(self.page_dir, self.name))

    @cached_property
    def manifest(self) -> dict:
        return json.loads(self.manifest_bytes)

    @cached_property
    def digest(self) -> str:
        """The captured artifact's identity, `RevisionArtifact.digest`."""
        return _digest(self.manifest_bytes)


def read_revision(page_dir: Path, revision: int) -> RevisionReading:
    """The one held reading of an immutable revision, in the layer its selection
    resolves to now: one held under another is replaced (`RevisionReading.layer`)."""
    page_dir = page_dir.absolute()
    event = revision_event(page_dir, revision)
    readings = memo(page_dir, _Readings)
    held = readings.get(event["activation"])
    return readings.hold(
        held
        if held is not None and not held.outlived()
        else RevisionReading(page_dir, event)
    )


def adopt_reading(page_dir: Path, revision: int, reading: SourceReading) -> None:
    """Hold the reading a check made of the source that is now `revision`."""
    page_dir = page_dir.absolute()
    memo(page_dir, _Readings).hold(
        RevisionReading(page_dir, revision_event(page_dir, revision), reading)
    )


def latest_title(page_dir: Path) -> tuple[int | None, str]:
    """The page's latest revision and its authored title, empty where the page has
    no revision or the revision no title."""
    revision = latest_revision(page_dir)
    if revision is None:
        return None, ""
    return revision, read_revision(page_dir, revision).document.title


class _Readings:
    """A page's held revision readings, least recently read first, within a budget.

    The budget is in authored source, since a reading's weight scales with it: a
    document, its passages and its words come to about twenty times the source (the
    corpus example's 336 KB
    to 8 MB, a median example's 11 KB to 0.2 MB). So 8 MB of source keeps one page's
    parses under about 160 MB. A reading is charged its source once it parses its
    document (`RevisionReading.document`), and nothing before, since until then it
    holds little more than the revision's manifest, once read. A normal history fits
    whole: some 180 revisions of the largest shipped example page (44 KB), about 700
    of the median one. A longer one re-parses an evicted revision a reader asks for
    again.

    Endpoints read from a thread pool, so every change is under the lock."""

    BUDGET = 8 * 1024 * 1024

    def __init__(self) -> None:
        # revision name → (the reading, what it is charged)
        self.held: dict[str, tuple[RevisionReading, int]] = {}
        self.size = 0
        self.lock = threading.Lock()

    def get(self, name: str) -> RevisionReading | None:
        with self.lock:
            held = self.held.get(name)
        return held[0] if held else None

    def hold(self, reading: RevisionReading) -> RevisionReading:
        """Hold `reading` as the newest read, charged its source once it has parsed
        its document, within the budget."""
        document = vars(reading).get("document")
        with self.lock:
            held = self.held.pop(reading.name, None)
            if held:
                self.size -= held[1]
            charge = len(document.data) if document is not None else 0
            self.held[reading.name] = (reading, charge)
            self.size += charge
            while self.size > self.BUDGET and len(self.held) > 1:
                _, evicted = self.held.pop(next(iter(self.held)))
                self.size -= evicted
        return reading


def active_enclosing(page_dir: Path) -> dict:
    """Where every id sits on the page the user is looking at.

    The newest valid revision is the live page. A page with no valid revision has
    nowhere for an element to sit."""
    revision = latest_revision(page_dir)
    if revision is None:
        return {}
    return read_revision(page_dir, revision).enclosing


class _Revisions(Stamped):
    """The vocabularies the page's revisions are read in (`revision_vocabulary`), one
    for each layer record, set of declarations and set of page widgets a revision
    captured. Each is kept beside the layer vocabulary it was composed over, and
    composed again once another replaces that.

    They are kept with the page rather than with the layer's vocabulary, which many
    pages may share (`layer._held`): kept with a shared vocabulary, they would
    outlast every page that read them."""


def revision_vocabulary(
    manifest: dict,
    declarations: bytes | None,
    page_dir: Path,
    *,
    layer: LayerVocabulary | None = None,
) -> dict:
    """The vocabulary this Leaf reads a revision of the page at `page_dir` in: the
    declarations it captured, `declarations`, over the layer its `manifest` selects,
    with the page widgets it captured. Every revision of the page selecting the same
    layer and declaring the same shares one read-only reading (`_Revisions`).

    A caller that also reads the layer's files passes the vocabulary they were
    composed with as `layer`, so both come from one installation
    (`layer.selected_vocabulary`); without it, the selection is resolved here."""
    return _revision_composition(manifest, declarations, page_dir, layer)[0]


def _revision_composition(
    manifest: dict,
    declarations: bytes | None,
    page_dir: Path,
    layer: LayerVocabulary | None,
) -> tuple[dict, tuple[dict, dict]]:
    widgets = tuple(
        path[1:]
        for path in manifest["resources"]
        if PurePosixPath(path).match("/" + PAGE_WIDGETS)
    )
    record = manifest["layer"]
    if layer is None:
        layer = selected_vocabulary(record, page_dir)
    # The composition is kept beside the one resolution it reads.
    held = memo(page_dir, _Revisions).of(
        (json.dumps(record, sort_keys=True), declarations, widgets), (layer,)
    )
    return once(
        held,
        "composition",
        lambda: _compose_revision(record, layer, declarations, widgets),
    )


def _compose_revision(
    record: dict,
    layer: LayerVocabulary,
    declarations: bytes | None,
    widgets: tuple[str, ...],
) -> tuple[dict, tuple[dict, dict]]:
    # The selected layer is validated where a Leaf composes its files
    # (`layer-registry.md`), so a revision declaring nothing over it is not
    # validated on a read.
    vocabulary = layer_vocabulary(record, layer)
    declared = json.loads(declarations) if declarations else {}
    composed = compose_page_registry(
        vocabulary,
        declared,
        [*layer_widgets(layer), *widgets],
        validated=(vocabulary, {}),
    )
    return composed.registry, (vocabulary, declared)


def _materialize(page_dir: Path, name: str) -> RevisionArtifact:
    """Read one immutable revision's manifest and retain its exact resource paths. The
    page's directory may have been edited by hand, so each path must be one a capture
    admits, since a copy of the page is written at it, and each file inside
    `revisions/`."""
    manifest_bytes = _read_stored(page_dir, name, manifest_path(page_dir, name))
    manifest = json.loads(manifest_bytes)
    resources = {
        logical: Resource(_stored(page_dir, digest, logical), resource_type(logical))
        for logical, digest in manifest["resources"].items()
    }
    for logical in resources:
        if (
            not logical.startswith(("/page/", "/media/"))
            or ".." in PurePosixPath(logical).parts
        ):
            raise PageUnreadable(
                f"{name} names a file at {logical}, outside the page", page_dir
            )
    _refuse_outside(
        page_dir, name, [resource.content for resource in resources.values()]
    )
    return RevisionArtifact(
        _read_stored(page_dir, name, _stored(page_dir, manifest["html"], "index.html")),
        MappingProxyType(resources),
        manifest_bytes,
        page_dir,
    )


def bind_imports(data: bytes, imports, address) -> bytes:
    """Rewrite each ``(start, end, target)`` import span to ``address(target)``."""
    return splice(
        data, [(start, end, _json(address(target))) for start, end, target in imports]
    )


def captured_imports(data: bytes, logical_path: str):
    """Yield each literal import of one captured module as its span and target.

    Page modules resolve through `resource_urls.authored_imports`, whose public-import
    boundary is intentionally narrower. The layer's modules and the runtime's are
    trusted, since composing the layer checks what they import. An import from another
    server is left to load from there, as a page module's is, and noted
    (`layer-import-remote`). A computed import, such as widget loading from the
    captured registry, binds at execution time and is not yielded.
    """
    if logical_path.startswith("/page/"):
        yield from authored_imports(data, logical_path)
        return
    for start, end, specifier in javascript_imports(data):
        reference = dependency_reference(specifier, logical_path, module=True)
        if reference is None:
            note(capture_finding("layer-import-remote", logical_path, specifier))
            continue
        target, _suffix = reference
        yield start, end, target
