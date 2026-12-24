"""Static checks for the saved source."""

from pathlib import Path
from typing import NamedTuple

from leaf.base.findings import Finding
from leaf.base.page_memory import Slot, memo
from leaf.log.projection import page_reading
from leaf.log.thread_context import (
    active_threads,
    placements,
    thread_ids,
    thread_names,
)
from leaf.records.authored_checks.documents import (
    authored_document_checks,
    sample_errors,
)
from leaf.records.authored_checks.source_history import (
    EMPTY_READING,
    FIRST_REVISION,
    Transition,
    revision_moves,
    transition,
)
from leaf.records.markup_checks.markup import unpointable_blocks
from leaf.source.anchor_capture import value_copies
from leaf.source.capture_refusals import ArtifactError
from leaf.source.data import (
    drawn_readings,
    read_contracts,
    read_data,
)
from leaf.source.layer import other_serving_leaf
from leaf.source.reading import SourceReading
from leaf.source.registry.contract import RegistryError
from leaf.source.registry.storage import IncompatibleLayer
from leaf.source.revision_artifact import (
    RevisionArtifact,
    capture_artifact,
    document_drops,
    page_files,
    read_revision,
    resource_type,
)
from leaf.source.structure import SourceDocument
from leaf.source.styles import css_drops, read_css
from leaf.source.vocabulary import read_page_registry


class SourceCheck(NamedTuple):
    """One complete reading of the exact source bytes.

    `reading` is the document under `registry` (none where the page has no
    vocabulary), read once for the whole check; the revision activation writes from
    it adopts it (`revision_artifact.adopt_reading`). `declarations` are the page's
    own, which `registry` composes over its layer. `errors` holds what refuses the
    source and `notes` what the check advises, which `source_advice` reports.
    `artifact` is the source's capture, which `page check` can draw even where `errors`
    refuse the source, or None where a file or the vocabulary leaves none to take.
    `moves` says where the revision would leave the threads it moves
    (`source_history.revision_moves`)."""

    reading: SourceReading
    registry: dict | None
    errors: list[Finding]
    moves: dict[str, dict | None]
    artifact: RevisionArtifact | None = None
    revision: Transition = FIRST_REVISION
    notes: tuple[Finding, ...] = ()
    declarations: dict | None = None

    @property
    def document(self) -> SourceDocument:
        return self.reading.document


def _source_bytes(page_dir: Path) -> tuple[bytes, Finding | None]:
    path = page_dir / "index.html"
    try:
        data = path.read_bytes()
    except FileNotFoundError:
        return b"", Finding("no-source", values={"path": str(path)})
    try:
        data.decode("utf-8")
    except UnicodeDecodeError as error:
        return data, Finding(
            "not-utf8", values={"path": str(path), "error": str(error)}
        )
    return data, None


def _page_file_drops(page_dir: Path) -> list[Finding]:
    """What a browser drops from each stylesheet under `page/` (`styles.css_drops`), as
    the document's own sheets get from `document_drops`. What delivery's reader can't
    read in one, or a file that isn't UTF-8, the capture refuses."""
    found = []
    for path in page_files(page_dir):
        if resource_type(path) != "text/css":
            continue
        try:
            css = (page_dir / path.lstrip("/")).read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        if not read_css(css).broken:
            found.extend(css_drops(css, path))
    return found


def moved_threads(
    page_dir: Path, events: list, after: int, checked: SourceCheck
) -> list[Finding]:
    """The open threads that revisions after `after` moved and that still stand
    where the move put them.

    The server activates a valid save before anyone checks it, and the event that
    does names each thread the revision moved, so the moves are read from the log;
    the moves activating `checked` would make (`checked.moves`) take their
    thread's place. A reply that has since placed the thread itself, resolving it,
    or taking back the reaction that opened it leaves the move out. `page check` asks
    for the moves at the active revision, and the first reply on a revision
    (`thread._revision_advice`) for those since the agent's last reply."""
    names = thread_names(events)
    placed = {}
    for event in events:
        for thread, anchor in placements(event, names).items():
            placed[thread] = event, anchor
    threads = active_threads(page_dir, events)
    recorded = {
        thread: anchor
        for thread, (event, anchor) in placed.items()
        if event.get("revision", 0) > after
        and thread in event.get("moved", {})
        and thread not in checked.moves
        and thread in threads
        and not threads[thread]["resolved"]
    }
    return [
        Finding(
            "relocated-anchor",
            values={"thread": thread, "element": anchor["element"] if anchor else None},
        )
        for thread, anchor in {**recorded, **checked.moves}.items()
    ]


def dropped_quotes(page_dir: Path, events: list, checked: SourceCheck) -> list[Finding]:
    """Each open thread on a user's selection in data, as in a bound file's preview,
    whose source has changed since the selection and whose new value doesn't hold the
    selected words by the file's reading of it.

    A change to data makes no revision, so nothing moves such a thread and no move
    names it (`moved_threads`), and the page shows it on no passage. A selection
    follows its subject into a later value only where it names an `identity`
    (`resolveAnchor`); any other stays on the data the user saw, which the page shows
    as earlier data. A detached selection names no copy to lose. A quote the agent
    gives isn't judged. It records no data it was found in, so a quote the data never
    held would read as one a change dropped, and the page shows such a thread on its
    element once its words go.

    The file's reading stands in for the drawn words, as it does for a revision's, so
    this is evidence for the agent to weigh, never a refusal: where the readings
    differ, a thread the page still places may be named."""
    registry = checked.registry
    if registry is None:
        return []
    found = []
    for thread, record in active_threads(page_dir, events).items():
        anchor = record["anchor"] or {}
        quote, element, source = (anchor.get(k) for k in ("quote", "element", "source"))
        if (
            record["resolved"]
            or "datum" not in anchor
            or anchor.get("detached")
            or not (quote and element and source and anchor.get("identity"))
        ):
            continue
        reading = (
            drawn_readings(page_dir, checked.document, registry, {element})
            .get(element, {})
            .get(source)
        )
        if (
            reading is None
            or reading["revision"] == anchor.get("source_revision")
            or value_copies(reading["value"], quote)
        ):
            continue
        found.append(
            Finding(
                "dropped-quote",
                values={"thread": thread, "element": element, "quote": quote},
            )
        )
    return found


def covered_rewrites(
    page_dir: Path, events: list, after: int, checked: SourceCheck
) -> list[Finding]:
    """The elements whose text the agent has changed since revision `after` under an
    edit of the user's that still stands, so the page shows none of the change. `events`
    hold the one that activates `checked`, whose `restated` may take the edit back.

    The page shows the user's text from the first of their edits that stand to the last,
    so a change since that first one is a change they haven't seen, even where they have
    edited again. Text the agent took from their last edit is the text shown."""
    page = page_reading(checked.reading, events, checked.revision.candidate)
    edits = {}
    for action in page.projection.in_force.values():
        record = (action["meaning"].get("state") or {}).get("record") or {}
        if record.get("kind") == "body":
            edits.setdefault(action["meaning"]["unit"], []).append(action)

    def body(document: SourceDocument, element: str) -> str:
        return document.by_id.get(element, {}).get("body", "").strip()

    found = []
    for element, (first, *_) in edits.items():
        since = read_revision(page_dir, max(after, first["revision"])).document
        if body(checked.document, element) not in (
            body(since, element),
            edits[element][-1]["detail"]["value"].strip(),
        ):
            found.append(
                Finding(
                    "covered-rewrite",
                    values={
                        "element": element,
                        "marked": element in checked.document.restated,
                        "page": str(page_dir),
                    },
                )
            )
    return found


def source_advice(page_dir: Path, checked: SourceCheck) -> list[Finding]:
    """What `page check` and the first reply on a revision
    (`thread._revision_advice`) advise beside what `check_source` found: the
    source's non-blocking drift, what the page's own declarations advise
    (`declarations.declaration_advice`), and a live server running another Leaf
    (`layer.other_serving_leaf`). It is read apart from the check, which every
    reply and activation runs, because judging the page's recorded data can take a
    cold process about 200 ms on a large page."""
    from leaf.records.authored_checks.declarations import declaration_advice

    parser = checked.document
    stored_data = read_data(page_dir, checked.registry)
    served = other_serving_leaf(page_dir)
    return [
        *checked.notes,
        *(
            declaration_advice(
                checked.declarations,
                checked.registry,
                page_dir / "page" / "registry.json",
            )
            if checked.registry is not None and checked.declarations
            else ()
        ),
        *(
            Finding(
                "unreadable-data",
                values={"source": source, "error": reading["error"]},
            )
            for source, reading in stored_data["sources"].items()
            if "error" in reading
        ),
        *unpointable_blocks(parser),
        *(
            [
                Finding(
                    "another-leaf-serving",
                    values={
                        "page": str(page_dir),
                        "path": served.get("path"),
                        "commit": served.get("commit"),
                        "installed": served.get("installed"),
                    },
                )
            ]
            if served is not None
            else []
        ),
    ]


class _Reading(Slot):
    """The page's last source reading, by the document's bytes and the vocabulary. Most
    of a check is reading the document, so one made again because the log moved, which a
    transaction may have to make while the user's own message waits for it, costs
    little."""


def check_source(page_dir: Path, events: list) -> SourceCheck:
    """Validate the saved source's declarations and derive automatic anchor moves.

    Each finding's code decides whether it refuses the source (`errors`) or is
    reported beside it (`notes`)."""
    data, source_error = _source_bytes(page_dir)
    if source_error:
        return SourceCheck(EMPTY_READING, None, [source_error], {})
    html = data.decode("utf-8")
    errors = []
    page_registry = None
    try:
        page_registry = read_page_registry(page_dir)
        registry = page_registry.registry if page_registry is not None else None
        if page_registry is None:
            errors.append(Finding("no-layer", values={"page": str(page_dir)}))
    except IncompatibleLayer as error:
        return SourceCheck(
            SourceReading(SourceDocument(html), None), None, list(error.findings), {}
        )
    except RegistryError as error:
        registry = None
        errors.extend(error.findings)
    reading = memo(page_dir, _Reading).get(
        (data, registry), lambda: SourceReading(SourceDocument(html), registry)
    )
    document = reading.document
    contracts = read_contracts(page_dir)
    document_errors = authored_document_checks(
        document,
        events,
        registry,
        thread_ids(events),
    )
    errors.extend(document_errors)
    errors.extend(
        sample_errors(page_dir, document, events, document, registry, contracts)
    )
    # The capture reads the document and the files it names whatever the markup
    # holds, so one check reports both; it needs only the vocabulary. Each problem
    # has one of the two as its owner (`documents.authored_document_checks`).
    artifact = None
    if registry is not None:
        assert page_registry is not None
        try:
            artifact = capture_artifact(page_dir, document, registry)
        except ArtifactError as error:
            errors.extend(error.findings)
    errors.extend(document_drops(document))
    errors.extend(_page_file_drops(page_dir))
    notes = tuple(error for error in errors if not error.refuses)
    errors = [error for error in errors if error.refuses]
    revision = transition(page_dir, artifact)
    return SourceCheck(
        reading,
        registry,
        errors,
        revision_moves(page_dir, events, reading, revision),
        artifact,
        revision,
        notes,
        page_registry.declarations if page_registry is not None else None,
    )
