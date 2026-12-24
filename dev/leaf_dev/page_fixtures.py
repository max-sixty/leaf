"""Read and prepare one complete authored page fixture.

The source owns its package selection, versions, history, data and media addresses.
A product document's markup is read with the parts other sources own composed into it
(`leaf_dev.docs`). Preparation supplies local companion media and resolves any
remaining addresses from the checkout's pinned asset tree, or a build's explicit draft
tree. Preview, publication and render probes share this boundary rather than adding
content inputs in their callers.
"""

import functools
import json
import os
import re
import shutil
import subprocess
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Literal, Protocol

import click
from click.testing import CliRunner

from leaf.base.event_reader import read_events
from leaf.base.schema import (
    HTML_NAME,
    MEDIA_DIR,
    MEDIA_TYPES,
    OBSERVATIONS_ARCHIVE_DIR,
    OBSERVATIONS_FILE,
)
from leaf.base.state import EVENTS_FILE
from leaf.commands.cli import cli
from leaf.log.observation_log import append_observations
from leaf.serving.media import media_name
from leaf.source.registry.storage import layer_packages
from leaf.source.revision_artifact import (
    Resource,
    capture_artifact,
    capture_local_resource,
)
from leaf.source.structure import SourceDocument
from leaf_dev import ROOT, docs
from leaf_dev.example_data import (
    DEVELOPER_GALLERIES,
    PRODUCT_DOCS,
    data_operations,
    example_versions,
    file_bindings,
    file_companions,
    seed_log,
)
from leaf_dev.leaf_assets import assets_checkout, pinned_assets, pinned_copy

DEFAULT_PACKAGES = ROOT / "examples" / "layer.json"
# Where a page directory built from an example holds the files its editors edit.
PAGE_FILES_DIR = "files"


@dataclass(frozen=True, slots=True)
class PageFixture:
    source: Path
    page_files: Path | None
    # The `.files/` companion and the binding naming each file in it.
    bound_files: Path | None
    bindings: dict[str, str]
    packages: tuple[str, ...]
    media: Path
    data: tuple[dict, ...]
    versions: tuple[Path, ...]
    seed: Path | None
    runtime: Path
    env: dict[str, str] | None


@dataclass(frozen=True, slots=True)
class PreparedPage:
    data_sources: int
    versions: int


def record_run_context(
    page: Path,
    *,
    purpose: Literal["test", "automated", "user-review", "author-preview"],
    run: Path,
    authored_source: Path | None = None,
    test: str | None = None,
) -> None:
    """Record a developer run's declared purpose in the page's diagnostic history.

    Call at the boundary that knows why this page will be used, before its inputs,
    including after a page template is copied or a retained preview resumes. Fixture
    preparation alone says nothing about its eventual reader. `run` reuses that
    caller's existing run, isolated state, or preview-slot path; neither this
    declaration nor its absence identifies who makes an individual gesture.
    """
    append_observations(
        page,
        [
            {
                "source": "developer",
                "type": "run_context",
                "purpose": purpose,
                "run": str(run.resolve()),
                **(
                    {"authored_source": str(authored_source.resolve())}
                    if authored_source is not None
                    else {}
                ),
                **({"test": test} if test is not None else {}),
            }
        ],
    )


def _directory_manifest_candidates(source: Path) -> list[Path]:
    candidates = [source.parent / "layer.json"]
    # The developer galleries take the worked examples' package selection and media.
    if source.parent.match(DEVELOPER_GALLERIES.as_posix()):
        candidates.append(source.parent.parent / "layer.json")
    return candidates


def source_manifest_candidates(source: Path) -> list[Path]:
    return [source.with_suffix(".layer.json"), *_directory_manifest_candidates(source)]


def source_manifest(source: Path) -> Path | None:
    return next(
        (path for path in source_manifest_candidates(source) if path.is_file()), None
    )


def source_packages(source: Path, base: Path = ROOT) -> list[str]:
    """The packages `source` selects, as `page init` takes them when it runs in `base`:
    this checkout's root for `arms.run_leaf`, the selected runtime for `preview.leaf`.
    A manifest's path names a directory every checkout holds, so it stays as written.
    """
    # A page directory's `index.html` takes the selection its layer record keeps. The
    # record names each package copy the page holds by its path from the page
    # directory. The copy is one directory wherever `page init` runs, so that path is
    # restated from `base`.
    page = source.parent
    if (packages := layer_packages(page)) is not None:
        return [
            value
            if re.fullmatch(HTML_NAME, value)
            else os.path.relpath(page / value, base)
            for value in packages
        ]
    manifest = source_manifest(source) or DEFAULT_PACKAGES
    return json.loads(manifest.read_text(encoding="utf-8"))


def layer_media(manifest: Path) -> Path | None:
    """The media a layer's pages share: `media/` beside its manifest in the tree, or
    else at that path in the checkout's pinned assets, where the example catalog's
    live (`leaf_dev.leaf_assets`)."""
    media = manifest.parent / "media"
    return media if media.is_dir() else pinned_copy(media)


@functools.cache
def example_media() -> Path:
    """The media the example catalog's pages share, content-addressed as
    `leaf page media` names them (examples/AGENTS.md, "Media")."""
    media = layer_media(DEFAULT_PACKAGES)
    assert media is not None
    return media


def media_manifest(source: Path) -> Path | None:
    """The directory manifest that owns shared `media/` for `source` (ignoring per-file
    `<stem>.layer.json` package sidecars so an example in a subdirectory still resolves
    and watches the catalog's shared `media/`)."""
    manifest = next(
        (path for path in _directory_manifest_candidates(source) if path.is_file()),
        None,
    )
    if manifest is None and (checkout := assets_checkout(source.resolve())):
        manifest = checkout / DEFAULT_PACKAGES.relative_to(ROOT)
    return manifest


def media_source(source: Path) -> Path:
    """A page's own `media/`, else its layer's. A page in a checkout (this one or an
    arm's copy) that has no layer of its own, such as a test fixture, shares that
    checkout's example catalog media; a page outside any checkout keeps only its own."""
    media = source.parent / "media"
    if media.is_dir():
        return media
    manifest = media_manifest(source)
    if manifest is None:
        return media
    return layer_media(manifest) or media


def product_document(path: Path) -> bool:
    """Whether `path` is a product document of a checkout, this one or an arm's copy,
    which its builder composes from this checkout's owners (`leaf_dev.docs`)."""
    checkout = assets_checkout(path)
    return checkout is not None and path.parent == checkout / PRODUCT_DOCS


def authored_markup(path: Path, assets: Path | None = None) -> str:
    """The markup a builder installs for one authored version: the file as written, and
    for a product document, with what other sources own composed into it."""
    markup = path.read_text(encoding="utf-8")
    if not product_document(path):
        return markup
    return docs.compose(path, markup, assets=assets)


def composition_inputs(path: Path) -> tuple[list[Path], list[Path]]:
    """Composition inputs besides `path` and the asset pin, including discovery trees."""
    from leaf_dev import corpus

    if root := corpus.source_root(path):
        return corpus.composition_inputs(root)
    return (docs.inputs(path) if product_document(path) else []), []


def refresh_composition(source: Path) -> None:
    """Materialize a generated fixture before reading its markup and companions."""
    from leaf_dev import corpus

    if root := corpus.source_root(source):
        corpus.generate(root)


def read_fixture(
    source: Path,
    *,
    runtime: Path = ROOT,
    env: dict[str, str] | None = None,
    base: Path = ROOT,
) -> PageFixture:
    """Read authored companions using the runtime that will consume produced data.

    Source and runtime are independent: a paired preview can share one authored input
    while each arm supplies its own package producer and matching data contract, and
    admits and acknowledges the seed with its own Leaf (`admit_events`).

    `base` is the directory the fixture's builder runs `page init` in
    (`source_packages`), which is not always the runtime: `arms.run_leaf` runs an
    arm's launcher from this checkout's root.
    """
    seed = seed_log(source)
    files, bound, _ = file_companions(source)
    return PageFixture(
        source=source,
        page_files=files if files.is_dir() else None,
        bound_files=bound if bound.is_dir() else None,
        bindings=file_bindings(source),
        packages=tuple(source_packages(source, base)),
        media=media_source(source),
        data=tuple(data_operations(source, runtime=runtime, env=env)),
        versions=tuple(example_versions(source)),
        seed=seed if seed.is_file() else None,
        runtime=runtime,
        env=env,
    )


def package_selection_args(packages) -> list[str]:
    """The source's packages as `page init` takes them, including an empty selection."""
    return [arg for package in packages for arg in ("--package", package)] or [
        "--no-packages"
    ]


class LeafRunner(Protocol):
    """Runs one leaf command to completion and fails if it does. Preparation reads
    nothing it returns; each caller's runner keeps its own environment, working
    directory and failure report."""

    def __call__(self, *args: str, input_text: str | None = None) -> object: ...


def leaf_in_process(*args: str, input_text: str | None = None) -> None:
    """The `LeafRunner` that runs a command in this process, with its environment
    and working directory, failing with the command's output."""
    result = CliRunner().invoke(cli, list(args), input=input_text)
    if result.exit_code:
        raise click.ClickException(
            f"leaf {' '.join(args)}: {result.output}"
        ) from result.exception


def import_referenced_media(
    page: Path,
    documents: list[str],
    run_leaf: LeafRunner,
    *,
    source: Path,
    assets: Path | None = None,
) -> None:
    """Materialize authored media addresses from the source checkout's asset tree.

    Revision capture discovers the inputs, including CSS and live samples; asset
    filenames do not select page content. Local
    media already copied into the page wins. A build may supply unpublished assets
    explicitly, so draft markup is validated against its own bytes rather than the
    ordinary pin. Unresolved references keep capture's ordinary refusal.
    """
    checkout = assets_checkout(source)
    if assets is None and checkout is None:
        return

    @functools.cache
    def selected_media() -> dict[str, Path]:
        """Index the selected asset tree only when a missing reference needs it."""
        if assets is not None:
            directory = assets
        else:
            assert checkout is not None
            directory = pinned_assets(checkout)
        return {
            media_name(candidate.read_bytes(), candidate.suffix): candidate
            for candidate in sorted(directory.rglob("*"))
            if candidate.is_file() and candidate.suffix.lower() in MEDIA_TYPES
        }

    def read_resource(path: str) -> Resource:
        if (
            path.startswith(f"/{MEDIA_DIR}/")
            and not (page / path.removeprefix("/")).is_file()
            and (candidate := selected_media().get(path.removeprefix(f"/{MEDIA_DIR}/")))
        ):
            run_leaf("page", "media", str(page), str(candidate))
        return capture_local_resource(page, path)

    from leaf.source.layer import selected_vocabulary

    # The arm preparing the page may speak another protocol, which this Leaf would
    # refuse to serve; finding the media its documents name needs only a vocabulary,
    # composed from the page's selection, which this Leaf reads at any protocol. Its
    # `$layer` names the selection, whose files a document may name. A base arm from
    # before pages composed their layer at read time vendored it.
    if (packages := layer_packages(page)) is not None:
        layer = {"packages": packages}
        registry = {**selected_vocabulary(layer, page).registry, "$layer": layer}
    else:
        registry = json.loads((page / "registry.json").read_text(encoding="utf-8"))
    for document in documents:
        capture_artifact(
            page, SourceDocument(document), registry, read_resource=read_resource
        )


def _seed_data(fixture: PageFixture, page: Path, run_leaf: LeafRunner) -> None:
    for operation in fixture.data:
        run_leaf(
            "data",
            "set",
            str(page),
            operation["source"],
            input_text=json.dumps(operation["value"]),
        )


def literal_seeds(fixture: PageFixture) -> list[dict]:
    """The companion values written out in `.data.json` rather than captured."""
    return [operation for operation in fixture.data if operation["kind"] != "capture"]


def refresh_data(
    fixture: PageFixture, page: Path, run_leaf: LeafRunner, *, literals: bool = False
) -> None:
    """Publish changed authored captures without replaying the page's seed data.

    `$captures` names the fixture files that remain authoritative. Literal
    companion values are initial state, so a resumed or live preview preserves
    what the page now holds there until an edit to the companion (`literals`)
    changes them. Unchanged captures retain their run receipts;
    sources no longer captured remain available to historical revisions.
    """
    from leaf.records.page_data import working_data_bindings
    from leaf.source.data import read_data
    from leaf.source.vocabulary import load_registry

    registry = load_registry(page)
    current = read_data(page, registry)["sources"]
    bindings, _ = working_data_bindings(page, registry, read_events(page))
    for operation in fixture.data:
        if operation["kind"] != "capture" and not literals:
            continue
        held = current.get(operation["source"])
        if (
            held is None
            or "value" not in held
            or json.dumps(held["value"], sort_keys=True)
            != json.dumps(operation["value"], sort_keys=True)
            or held["contract"] != bindings.get(operation["source"])
        ):
            run_leaf(
                "data",
                "set",
                str(page),
                operation["source"],
                input_text=json.dumps(operation["value"]),
            )


def copy_page_logs(page: Path, evidence: Path) -> None:
    """Copy `page`'s event log and diagnostics into `evidence`, including the
    diagnostics rotated into `observations/`, so `leaf-dev logs timeline` reads the
    copy as it would the page (`observation_log.read_observations`)."""
    for name in (EVENTS_FILE, OBSERVATIONS_FILE):
        if (page / name).exists():
            shutil.copy(page / name, evidence / name)
    if (page / OBSERVATIONS_ARCHIVE_DIR).is_dir():
        shutil.copytree(
            page / OBSERVATIONS_ARCHIVE_DIR,
            evidence / OBSERVATIONS_ARCHIVE_DIR,
            dirs_exist_ok=True,
        )


def read_event_lines(path: Path) -> list[dict]:
    """The events a log file holds, one JSON object per line, as each writer would
    hand it over. The log's grammar joins events with "\n", never `splitlines()`,
    whose wider class breaks a U+2028 inside a message."""
    return [
        json.loads(line)
        for line in path.read_text(encoding="utf-8").split("\n")
        if line.strip()
    ]


# Run by the page's own runtime, so its admission admits each event and writes the
# ack: another Leaf refuses a page at a different protocol, and would
# write the events in its own shape rather than the page's. Each event goes through
# the door every writer uses, so the log holds what a real page's would: admission
# refuses an event no writer could send and writes the fields it derives, such as an
# action's meaning. With `stamped`, an event waits for the stamp of the revision it
# names, as its writer did; otherwise the door refuses one naming a revision the page
# lacks. With `acknowledge`, an ack acknowledges every event in the log. It prints
# how many events it admitted.
ADMIT = """
import json
import sys
from pathlib import Path
from leaf.agents.delivery import record_ack
from leaf.records.event_contracts import append_admitted
from leaf.log.event_log import EventRefused
from leaf.base.files import list_revisions
from leaf.records.transaction import PageTransaction

page = Path(sys.argv[1])
stamped, acknowledge = (flag == "1" for flag in sys.argv[2:])
newest = list_revisions(page)[-1]
admitted = 0
with PageTransaction(page) as transaction:
    for event in json.load(sys.stdin):
        if stamped and event.get("revision", newest) > newest:
            break
        try:
            append_admitted(transaction, event)
        except EventRefused as error:
            sys.exit(f"event {event.get('id')!r} refused: {error}")
        admitted += 1
    if acknowledge and transaction.events:
        record_ack(transaction, transaction.events[-1]["seq"])
print(admitted)
"""


def admit_events(
    runtime: Path,
    page: Path,
    events: list[dict],
    *,
    log: Path,
    env: dict[str, str] | None,
    stamped: bool = False,
    acknowledge: bool = False,
) -> int:
    """Append the leading `events` to `page` through `runtime`'s own door
    (`ADMIT`) and return how many it admitted: all of them unless `stamped` holds
    back those naming a revision not yet stamped. A refusal fails with the
    admission's message, naming `log`, the file the events came from."""
    result = subprocess.run(
        [
            *("uv", "run", "-q", "--no-dev", "--project", str(runtime)),
            *("python", "-I", "-c", ADMIT, str(page)),
            *("1" if flag else "0" for flag in (stamped, acknowledge)),
        ],
        input=json.dumps(events),
        capture_output=True,
        text=True,
        env=env,
        check=False,
    )
    if result.returncode:
        raise click.ClickException(f"admitting {log}: {result.stderr.strip()}")
    return int(result.stdout)


def prepare_page(
    page: Path,
    fixture: PageFixture,
    run_leaf: LeafRunner,
    *,
    initialize: bool = True,
    seed_log: bool = True,
    current_note: str = "Draft as authored",
    earlier_note: str = "Earlier draft",
    each_version: Callable[[Path], None] | None = None,
    dressed: Callable[[str], str] | None = None,
    assets: Path | None = None,
) -> PreparedPage:
    """Build one page directory from an authored fixture.

    `leaf-dev preview`, `leaf-dev site build`, and the render harness's `serve` all build through
    here. The saved source is written before the data operations, because
    `leaf data set` validates a source against the page's markup and the active
    revision is the one that has to bind it. Versions are then stamped oldest first,
    and each seed event is admitted once the revision it names is stamped, so a
    revised example reads in the order it happened: a version, what the user said
    about it, then the version that answered and the reply that says so. An ack
    acknowledges the seed, since a seed is history: an unacknowledged one would hand
    the next agent session questions the log already answers.

    The `.files/` companion is copied into the page directory's `files/` and each of
    its bindings granted there, so the grant travels with the page directory to a
    preview, the site's container or a test, and each copy edits its own files.

    `each_version` is called with each version's source once it is stamped and the
    seed events it holds are in the log, so it reads the page as a builder leaves it
    at that version. `dressed` gives each version's markup what its host adds to it.
    """
    selection = package_selection_args(fixture.packages)
    if initialize:
        run_leaf("page", "init", *selection, str(page))
    if fixture.page_files is not None:
        shutil.copytree(fixture.page_files, page / "page", dirs_exist_ok=True)
    if fixture.bound_files is not None:
        shutil.copytree(fixture.bound_files, page / PAGE_FILES_DIR, dirs_exist_ok=True)
    for binding, path in fixture.bindings.items():
        run_leaf("file", "bind", str(page), binding, str(page / PAGE_FILES_DIR / path))
    markup = {version: authored_markup(version, assets) for version in fixture.versions}
    if dressed is not None:
        markup = {version: dressed(written) for version, written in markup.items()}
    (page / "index.html").write_text(markup[fixture.source], encoding="utf-8")
    if fixture.media.is_dir():
        shutil.copytree(fixture.media, page / "media", dirs_exist_ok=True)
    import_referenced_media(
        page,
        list(markup.values()),
        run_leaf,
        source=fixture.source,
        assets=assets,
    )
    _seed_data(fixture, page, run_leaf)
    seed = seed_log and fixture.seed is not None
    pending = read_event_lines(fixture.seed) if seed else []
    for order, version in enumerate(fixture.versions):
        last = order == len(fixture.versions) - 1
        (page / "index.html").write_text(markup[version], encoding="utf-8")
        run_leaf(
            "page", "stamp", str(page), "--text", current_note if last else earlier_note
        )
        if seed and (pending or last):
            admitted = admit_events(
                fixture.runtime,
                page,
                pending,
                log=fixture.seed,
                env=fixture.env,
                stamped=not last,
                acknowledge=last,
            )
            del pending[:admitted]
        if each_version is not None:
            each_version(version)
    return PreparedPage(
        data_sources=len({operation["source"] for operation in fixture.data}),
        versions=len(fixture.versions),
    )
