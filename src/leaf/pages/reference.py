"""What `leaf page reference` prints: how to write the page a package selection gives.

An author runs it once, before writing, so with no entry named it is one read that
holds everything a first page needs: what each selected package is for, then every
element with its purpose, its attributes and an example to copy, then the packages the
page could add. It is Markdown, since the examples are HTML an author copies and JSON
would escape them.

An entry's `instructions` cover what an example can't show. They are most of the
registry's bulk and matter only to a page using that entry, so naming the entry prints
them, with the rest of its declaration and the contract of any data it reads. A
package's name prints that package's part of the guide. A `$` key or a data contract,
which only a widget's author or a data source's producer reads, prints as the registry's
own JSON.
"""

import json
import re
from pathlib import Path

from leaf.base.refusals import Refused
from leaf.pages.packages import cmd_package_list
from leaf.source.layer import (
    LayerVocabulary,
    selectable_packages,
    selected_vocabulary,
)
from leaf.source.registry.contract import (
    package_declarations,
    read_registry_declarations,
)
from leaf.source.registry.storage import require_layer
from leaf.source.vocabulary import require_candidate

# What an entry's heading, prose and example already say of its declaration.
SPOKEN = ("attributes", "description", "example", "instructions")


def cmd_reference(page_dir: Path, names: tuple[str, ...]) -> str:
    """The author's guide to the page's packages and elements, or the entries and
    packages `names` gives in full."""
    registry = require_candidate(page_dir).registry
    record = require_layer(page_dir)
    layer = selected_vocabulary(record, page_dir)
    if names:
        sections = [
            section
            for name in names
            for section in _named(name, registry, layer, record, page_dir)
        ]
        return "\n\n".join(dict.fromkeys(sections))
    advice = layer.instructions.get("author", {})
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


def _named(
    name: str, registry: dict, layer: LayerVocabulary, record: dict, page_dir: Path
) -> list[str]:
    """`name` in full. A name the page's layer doesn't declare is read from the package
    that would add it, so an author can read of an element before choosing its package."""
    here = _sections(name, registry, layer)
    if name in registry or name in [package.name for package in layer.packages]:
        return here
    selected = [package.root for package in layer.packages]
    package = next(
        (
            package
            for package, root in selectable_packages().items()
            if root not in selected and (name == package or name in _declared(root))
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
            *_sections(name, wider.registry, wider),
        ]
    if not here:
        raise Refused(
            f"no element, class or package {name}; this page has "
            f"{', '.join(_elements(registry))}"
        )
    return here


def _declared(root: Path) -> dict:
    return read_registry_declarations(root / "registry.json") or {}


def _sections(name: str, registry: dict, layer: LayerVocabulary) -> list[str]:
    contracts = registry["$data"]["contracts"]
    entries = {**contracts, **registry, "$instructions": layer.instructions}
    if name not in entries and (at := [p for p in layer.packages if p.name == name]):
        guide = layer.instructions.get("author", {}).get(name, "")
        added = _elements(package_declarations(at[-1]))
        return [_guide(name, guide), *(_element(key, entries[key]) for key in added)]
    return [
        section for key in _answering(entries, name) for section in _whole(key, entries)
    ]


def _whole(name: str, entries: dict) -> list[str]:
    """An element with its instructions and the shape of the data it reads, or any other
    entry as the registry's JSON."""
    entry = entries[name]
    if name.startswith("$") or "schema" in entry:
        return [f"## `{name}`\n{_json(entry)}"]
    declared = {key: value for key, value in entry.items() if key not in SPOKEN}
    reads = [binding["contract"] for binding in entry.get("inputs", {}).values()]
    return [
        _element(name, entry),
        *filter(None, [entry.get("instructions")]),
        *([f"It declares:\n{_json(declared)}"] if declared else []),
        *(section for contract in reads for section in _whole(contract, entries)),
    ]


def _answering(entries: dict, name: str) -> list[str]:
    """The keys `name` asks for: the entry of that name, or each selector that has its
    words, as `img, video, audio` has `img` and `fieldset.lf-radio-group` has
    `.lf-radio-group`."""
    if name in entries:
        return [name]
    words = _words(name)
    return [key for key in entries if words and words <= _words(key)]


def _words(selector: str) -> set[str]:
    return set(re.findall(r"[\w-]+", selector))


def _json(value) -> str:
    return f"```json\n{json.dumps(value, ensure_ascii=False)}\n```"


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
    """Each other package with the first sentence it says of itself, the user's own
    first."""
    others = [
        package
        for package in cmd_package_list()["packages"]
        if package["description"] and package["name"] not in selected
    ]
    return "\n".join(
        f"- `{package['name']}`"
        f"{' (installed by the user)' if package['installed'] else ''}:"
        f" {package['description'].split('. ', 1)[0].rstrip('.')}."
        for package in sorted(others, key=lambda package: not package["installed"])
    )
