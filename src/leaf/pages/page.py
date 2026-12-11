"""Vocabulary and instructions for a page's selected layer, before markup is authored.

Shared package instructions live under `$instructions` in `cmd_vocabulary` (`leaf page
vocabulary`). `page_instructions` (`leaf page instructions`) returns only the
instructions of an explicit `--use` / `--contract` selection and its registry-declared
dependencies, never the current HTML: that reading must be available before the author
writes or copies any markup. Vocabulary entries have one reader, the author; data
contracts and packages keep separate audiences for the different responsibilities they
actually declare.
"""

from collections.abc import Collection
from pathlib import Path

from leaf.base.refusals import Refused
from leaf.source.layer import selected_vocabulary
from leaf.source.registry.contract import is_element_name
from leaf.source.registry.storage import layer_record
from leaf.source.structure import SourceDocument
from leaf.source.vocabulary import require_candidate


def instruction_selection(
    registry: dict, entries: Collection[str], contracts: Collection[str]
) -> tuple[list[str], list[str]]:
    """Close an explicit vocabulary selection over examples and data inputs.

    Optional member alternatives are not dependencies. An optional component used
    in the selected entry's example is, because copying that example uses it.
    Sets bound cyclic examples and shared dependencies to one reading each.
    """
    declarations = {
        name: entry for name, entry in registry.items() if not name.startswith("$")
    }
    data_contracts = registry.get("$data", {}).get("contracts", {})
    selected_entries = set()
    selected_contracts = set(contracts)
    pending = list(entries)
    while pending:
        name = pending.pop()
        if name not in declarations:
            # Authors land here asking for a Layout class, which the page's CSS
            # provides and page-layout.md describes, outside the registry.
            raise Refused(
                f"unknown instructions vocabulary entry {name!r}: the page's registry"
                " declares no element or idiom by that name (its keys list the"
                " vocabulary); Layout classes such as `layout-column` aren't entries,"
                " and page-layout.md describes them"
            )
        if name in selected_entries:
            continue
        selected_entries.add(name)
        entry = declarations[name]
        if example := entry.get("example"):
            pending.extend(
                node.tag
                for node in SourceDocument(example, fragment=True).tree.find_all(True)
                if node.source_location is not None and is_element_name(node.tag)
            )
        # A contract's instructions reach whoever writes either side of it: the widget
        # that reads a value and the one that holds it for others. An input that only
        # reads another widget's output may name a contract no selected package
        # declares, and the page then has no instructions for it.
        selected_contracts.update(
            spec["contract"]
            for side in ("inputs", "outputs")
            for spec in entry.get(side, {}).values()
            if spec["contract"] in data_contracts
        )
    for contract in sorted(selected_contracts):
        if contract not in data_contracts:
            raise Refused(f"unknown instructions data contract {contract!r}")
    return sorted(selected_entries), sorted(selected_contracts)


def words(entry: dict) -> list[str]:
    """What each attribute of a vocabulary `entry` whose schema lists the words it
    takes (`enum`) may say, as its schema says it, such as the tones the layer
    paints (`registry.contract.stamp_words`): an author choosing one need not look
    it up."""
    return [
        f"`{attr}` takes one of: "
        + ", ".join(f"`{word}`" for word in spec["enum"])
        + "."
        for attr, spec in entry.get("attributes", {}).get("properties", {}).items()
        if "enum" in spec
    ]


def shared_instructions(page_dir: Path) -> dict[str, str]:
    """Composed package-level instructions by audience for `page_dir`'s layer."""
    record = layer_record(page_dir)
    assert record is not None
    vocabulary = selected_vocabulary(record, page_dir)
    return {
        Path(name).stem: text + "\n"
        for name, data in sorted(vocabulary.instructions.items())
        if (text := data.decode("utf-8").strip())
    }


def cmd_vocabulary(page_dir: Path) -> dict:
    """The candidate vocabulary with the layer's shared package instructions
    under `$instructions` (audience -> Markdown), so one `page vocabulary | jq`
    call reads both."""
    registry = require_candidate(page_dir).registry
    return {**registry, "$instructions": shared_instructions(page_dir)}


def page_instructions(
    page_dir: Path,
    *,
    entries: Collection[str] = (),
    contracts: Collection[str] = (),
) -> dict[str, str]:
    """Compose selected entry and contract instructions by their declared audience.

    Shared package instructions live under `$instructions` in `cmd_vocabulary`."""
    registry = require_candidate(page_dir).registry
    selected_entries, selected_contracts = instruction_selection(
        registry, entries, contracts
    )
    parts: dict[str, list[str]] = {}
    for contract in selected_contracts:
        declaration = registry["$data"]["contracts"][contract]
        for audience, text in sorted(declaration.get("instructions", {}).items()):
            parts.setdefault(audience, []).append(
                f"# Data contract `{contract}`\n\n{text.strip()}"
            )
    for name in selected_entries:
        said = [
            text.strip()
            for text in (
                registry[name].get("instructions"),
                *words(registry[name]),
            )
            if text
        ]
        if said:
            parts.setdefault("author", []).append(
                f"# Vocabulary `{name}`\n\n" + "\n\n".join(said)
            )
    return {
        audience: "\n\n".join(sections).rstrip() + "\n"
        for audience, sections in sorted(parts.items())
    }
