"""The vocabulary each of a page's documents is read in (`page_vocabulary`): a
revision's, the page declarations its capture kept, composed by this Leaf over the layer
of the package selection it kept (`revision_artifact.revision_vocabulary`), or the
candidate's, the page's own declarations over the layer its record selects
(`read_page_registry`). `page_layer` names the layer a document runs under, with the
identity a tab speaks to its server. `cmd_reference` adds the layer's shared package
instructions under `$instructions` for `leaf page reference`."""

from pathlib import Path

from leaf.base.files import file_stamp, latest_revision
from leaf.base.page_memory import Slot, memo
from leaf.base.refusals import Refused
from leaf.base.schema import LAYER_FILE
from leaf.source.layer import (
    layer_metadata,
    layer_vocabulary,
    layer_widgets,
    selected_vocabulary,
)
from leaf.source.registry.contract import (
    MODULES,
    read_registry_declarations,
    registry_error,
)
from leaf.source.registry.page import PAGE_WIDGETS, compose_page_registry
from leaf.source.registry.storage import layer_record, require_layer
from leaf.source.revision_artifact import read_revision


class _Candidate(Slot):
    """The page's candidate vocabulary, by its inputs' stamps and active revision."""


def load_registry(page_dir: Path):
    """The vocabulary of the page's layer, or None before `page init`."""
    record = layer_record(page_dir)
    if record is None:
        return None
    return layer_vocabulary(record, selected_vocabulary(record, page_dir))


def read_page_registry(page_dir: Path):
    """Read the mutable candidate's vocabulary and page declarations.

    Revision capture uses ``compose_page_registry`` directly with its captured
    declarations and file inventory. This filesystem reading is for callers
    examining the authored candidate, never an already activated revision.

    The candidate is validated where its layer or declarations differ from the
    active revision's, which were validated together when its vocabulary was
    composed: a page whose layer and declarations have not moved is not validated
    again. The page keeps the composition until any input file or the active
    revision changes.
    """
    page_dir = page_dir.absolute()
    widgets = tuple(
        (path.relative_to(page_dir).as_posix(), file_stamp(path))
        for path in sorted(page_dir.glob(PAGE_WIDGETS))
        if path.is_file()
    )
    active = latest_revision(page_dir)
    stamp = file_stamp(page_dir / LAYER_FILE)
    record = layer_record(page_dir)
    if record is None:
        return None
    # The key and the composition read one resolution of the selection
    # (`layer.selected_vocabulary`).
    layer = selected_vocabulary(record, page_dir)
    source = page_dir / "page" / "registry.json"
    key = (
        stamp,
        layer,
        file_stamp(source),
        widgets,
        active,
    )

    def compose():
        declarations = read_registry_declarations(source) or {}
        origin = source if declarations else page_dir / LAYER_FILE
        paths = {path for path, _ in widgets}
        candidate = compose_page_registry(
            layer_vocabulary(record, layer),
            declarations,
            [*layer_widgets(layer), *paths],
            source=origin,
            validated=read_revision(page_dir, active).inputs if active else None,
        )
        # Only a candidate can be corrected. A file added during capture may
        # stand in a stored revision without a declaration to load it.
        unnamed = paths.difference(candidate.registry[MODULES].values())
        if unnamed:
            raise registry_error("unnamed-module", origin, modules=sorted(unnamed))
        return candidate

    return memo(page_dir, _Candidate).get(key, compose)


def page_vocabulary(page_dir: Path, revision: int | None) -> dict | None:
    """The vocabulary one of the page's documents is read in.

    A revision's is composed from the page declarations and package selection its
    capture kept (`revision_artifact.revision_vocabulary`), so the page's later
    declarations and layer record don't change it. With no revision, the document is
    the candidate, so its vocabulary is the layer its record selects composed with the
    page's own declarations, the inputs a capture of it would keep. None before
    `page init`.
    """
    if revision is not None:
        return read_revision(page_dir, revision).registry
    candidate = read_page_registry(page_dir)
    return candidate.registry if candidate is not None else None


def page_layer(page_dir: Path, revision: int | None) -> dict:
    """The `$layer` a document of the page is delivered with (`layer.layer_metadata`):
    that of the layer `revision`'s capture selects, or with None of the page's own
    selection, refused as `require_layer` and `selected_vocabulary` refuse it.

    The selection is resolved anew on each call, so its identity follows a package
    installed or a copy replaced since, as the registry a server delivers with a
    document does (`runtime_selection.executing`). A revision's is the layer its
    held reading is read in (`revision_artifact.read_revision`)."""
    if revision is None:
        record = require_layer(page_dir)
        return layer_metadata(record, selected_vocabulary(record, page_dir))
    reading = read_revision(page_dir, revision)
    record = reading.manifest["layer"]
    # Resolved again only where it no longer resolves, to be refused as it is.
    layer = reading.layer or selected_vocabulary(record, page_dir)
    return layer_metadata(record, layer)


def active_registry(page_dir: Path) -> dict | None:
    """Read semantic commands against the same declarations as the live document."""
    return page_vocabulary(page_dir, latest_revision(page_dir))


def require_registry(page_dir: Path) -> dict:
    """The active revision's vocabulary, or the candidate before first activation."""
    registry = active_registry(page_dir)
    if registry is None:
        raise Refused(f"no {LAYER_FILE} in {page_dir}; run `leaf page init` first")
    return registry


def require_candidate(page_dir: Path):
    """The candidate's vocabulary (`read_page_registry`), refused before init."""
    candidate = read_page_registry(page_dir)
    if candidate is None:
        raise Refused(f"no {LAYER_FILE} in {page_dir}; run `leaf page init` first")
    return candidate


def cmd_reference(page_dir: Path, names: tuple[str, ...] = ()) -> str | dict:
    """What `leaf page reference` prints. With no `names`, the author's guide: the
    author instructions of each package the page selects, then every element with what
    it is for, the attributes it takes and a worked example, as Markdown. With `names`,
    those registry entries whole, `$` keys included."""
    registry = require_candidate(page_dir).registry
    if names:
        if missing := [name for name in names if name not in registry]:
            raise Refused(
                f"no entry named {', '.join(missing)} in this page's reference; "
                f"it has {', '.join(registry)}"
            )
        return {name: registry[name] for name in names}
    record = layer_record(page_dir)
    assert record is not None
    advice = selected_vocabulary(record, page_dir).instructions.get("author", {})
    packages = [f"# Package `{name}`\n\n{text.strip()}" for name, text in advice.items()]
    entries = [
        _entry_guide(name, entry)
        for name, entry in registry.items()
        if not name.startswith("$")
    ]
    return "\n\n".join([*packages, "# Elements", *entries]) + "\n"


def _entry_guide(name: str, entry: dict) -> str:
    """One element as an author first meets it: its purpose, attributes and example."""
    attributes = entry.get("attributes", {})
    required = attributes.get("required", ())
    taken = [
        attribute + ("" if attribute in required else "?") + _values(schema)
        for attribute, schema in attributes.get("properties", {}).items()
    ]
    return "\n".join(
        [
            f"## `{name}`" + (f" ({', '.join(taken)})" if taken else ""),
            entry["description"],
            *(["```html", entry["example"], "```"] if entry.get("example") else ()),
        ]
    )


def _values(schema: dict) -> str:
    """The values an attribute takes, where its schema lists them."""
    if schema.get("enum"):
        return "=" + "|".join(map(str, schema["enum"]))
    return "" if schema.get("type") == "boolean" else "=…"
