"""What `leaf page reference` prints: how to write the page a package selection gives.

An author runs it once, before writing, so with no entry named it is one read that
holds everything a first page needs: what each selected package is for, then every
element with its purpose, its attributes and an example to copy, then the packages the
page could add. It is Markdown, since the examples are HTML an author copies and JSON
would escape them.

An entry's `instructions` cover what an example can't show. They are most of the
registry's bulk and matter only to a page using that entry, so naming the entry prints
them, with the contract of any data it reads. A package's name prints that package's
part of the guide. A `$` key or a data contract, which only a widget's author or a data
source's producer reads, prints as the registry's own JSON.
"""

import json
import re
from pathlib import Path

from leaf.base.locations import paths_same
from leaf.base.refusals import Refused
from leaf.base.schema import BUNDLED_PACKAGES, DEFAULT_PACKAGE, INSTRUCTIONS_DIR
from leaf.source.layer import selectable_packages, selected_vocabulary
from leaf.source.registry.contract import read_registry_declarations
from leaf.source.registry.storage import require_layer
from leaf.source.vocabulary import require_candidate


def cmd_reference(page_dir: Path, names: tuple[str, ...]) -> str:
    """The author's guide to the page's packages and elements, or the entries and
    packages `names` gives in full."""
    registry = require_candidate(page_dir).registry
    record = require_layer(page_dir)
    if names:
        sections = [
            section
            for name in names
            for section in _named(name, registry, record, page_dir)
        ]
        return "\n\n".join(dict.fromkeys(sections))
    advice = selected_vocabulary(record, page_dir).instructions.get("author", {})
    return "\n\n".join(
        [
            *(_guide(name, text) for name, text in advice.items()),
            "# Elements",
            *(_element(name, registry[name]) for name in _elements(registry)),
            "# Packages this page could add\n\n" + _unselected(set(advice)),
        ]
    )


def _elements(registry: dict) -> list[str]:
    return [name for name in registry if not name.startswith("$")]


def _guide(package: str, text: str) -> str:
    return f"# Package `{package}`\n\n{text.strip()}"


def _named(name: str, registry: dict, record: dict, page_dir: Path) -> list[str]:
    """`name` in full. A name the page's layer doesn't declare is read from the package
    that would add it, so an author can read of an element before choosing its package."""
    layer = selected_vocabulary(record, page_dir)
    here = _sections(name, registry, layer.instructions)
    if name in registry or name in layer.instructions.get("author", {}):
        return here
    package = next(
        (
            package
            for package, root in selectable_packages().items()
            if package not in (DEFAULT_PACKAGE.name, *record["packages"])
            and (name == package or name in _declared(root))
        ),
        None,
    )
    if package is not None:
        wider = selected_vocabulary(
            {**record, "packages": [*record["packages"], package]}, page_dir
        )
        return [
            *here,
            f"This page doesn't select the package `{package}`, which would add:",
            *_sections(name, wider.registry, wider.instructions),
        ]
    if not here:
        raise Refused(
            f"no element, class or package {name}; this page has "
            f"{', '.join(_elements(registry))}"
        )
    return here


def _declared(root: Path) -> dict:
    return read_registry_declarations(root / "registry.json") or {}


def _sections(name: str, registry: dict, instructions: dict) -> list[str]:
    contracts = registry["$data"]["contracts"]
    entries = {**contracts, **registry, "$instructions": instructions}
    guide = instructions.get("author", {}).get(name)
    if guide is not None and name not in entries:
        root = selectable_packages().get(name)
        added = _elements(_declared(root)) if root else []
        return [_guide(name, guide), *(_element(key, entries[key]) for key in added)]
    return [
        section for key in _answering(entries, name) for section in _whole(key, entries)
    ]


def _whole(name: str, entries: dict) -> list[str]:
    """An element with its instructions and the shape of the data it reads, or any other
    entry as the registry's JSON."""
    entry = entries[name]
    if name.startswith("$") or "schema" in entry:
        return [f"## `{name}`\n```json\n{json.dumps(entry, ensure_ascii=False)}\n```"]
    reads = [binding["contract"] for binding in entry.get("inputs", {}).values()]
    return [
        _element(name, entry),
        *filter(None, [entry.get("instructions")]),
        *(section for contract in reads for section in _whole(contract, entries)),
    ]


def _answering(entries: dict, name: str) -> list[str]:
    """The keys `name` asks for: the entry of that name, or each selector it is a word
    of, as `img` is of `img, video, audio`."""
    if name in entries:
        return [name]
    return [key for key in entries if name in re.findall(r"[\w-]+", key)]


def _element(name: str, entry: dict) -> str:
    attributes = entry.get("attributes", {})
    required = attributes.get("required", ())
    taken = [
        name + ("" if name in required else "?") + _values(schema)
        for name, schema in attributes.get("properties", {}).items()
    ]
    return "\n".join(
        [
            f"## `{name}`" + (f" ({', '.join(taken)})" if taken else ""),
            entry["description"],
            *(["```", entry["example"], "```"] if entry.get("example") else ()),
        ]
    )


def _values(schema: dict) -> str:
    if schema.get("enum"):
        return "=" + "|".join(map(str, schema["enum"]))
    return "" if schema.get("type") == "boolean" else "=…"


def _unselected(selected: set[str]) -> str:
    """Each other package with the sentence that opens its author instructions, the
    user's own first."""
    others = [
        (paths_same(root, BUNDLED_PACKAGES / name), name, author)
        for name, root in selectable_packages().items()
        if name not in selected
        and (author := root / INSTRUCTIONS_DIR / "author.md").is_file()
    ]
    return "\n".join(
        f"- `{name}`{'' if bundled else ' (installed by the user)'}:"
        f" {_opening(author.read_text(encoding='utf-8'))}"
        for bundled, name, author in sorted(others)
    )


def _opening(text: str) -> str:
    paragraph = " ".join(text.strip().split("\n\n", 1)[0].split())
    return paragraph.split(". ", 1)[0].rstrip(".") + "."
