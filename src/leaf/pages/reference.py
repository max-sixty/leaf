"""What an author reads of the elements and classes a page can use, as Markdown
(`leaf page reference`).

With no names it prints what most pages are written from: the guide of each package
the page selects, each element and class with its description, the first paragraph of its
`instructions` and its example, and a line for each package this machine can add. So a
declaration's `instructions` open with a paragraph holding what every use of the element
needs, and later paragraphs hold what only some uses do. An element written inside
another shows in that one's heading and example. Plain HTML that Leaf styles prints
without its example, since an author knows how to write a table.

Naming entries prints each whole, with the data contracts it reads and the entries
written inside it. A name can be of a package the page doesn't select, so an author can
read about an element before choosing its package: the entry is read from the layer the
page would compose with that package added, and says which package to add.
"""

import json
from pathlib import Path

from leaf.base.refusals import Refused
from leaf.pages.packages import cmd_package_list
from leaf.source.layer import LayerVocabulary, selectable_packages, selected_vocabulary
from leaf.source.registry.contract import read_registry_declarations
from leaf.source.registry.storage import require_layer
from leaf.source.vocabulary import require_candidate

# The declaration keys an entry prints; it names the rest, which `$keys` describes and
# the package's own `registry.json` holds.
SPOKEN = ("description", "attributes", "instructions", "example", "owners")


def cmd_reference(page_dir: Path, names: tuple[str, ...] = ()) -> str:
    registry = require_candidate(page_dir).registry
    record = require_layer(page_dir)
    layer = selected_vocabulary(record, page_dir)
    if names:
        return "\n\n".join(_named(names, registry, record, layer, page_dir)) + "\n"
    return "\n\n".join(_overview(registry, record, layer)) + "\n"


def _overview(registry: dict, record: dict, layer: LayerVocabulary) -> list[str]:
    declared = [name for name in _entries(registry) if not registry[name].get("owners")]
    own = [name for name in declared if "lf-" in name]
    guides = layer.instructions.get("author", {})
    said = [
        "`leaf page reference PAGE NAME...` prints any element, class or package below "
        "whole.",
        *(
            f"# The `{package}` package\n\n{guide.strip()}"
            for package, guide in guides.items()
        ),
        "# Elements and classes",
        *(_brief(name, registry) for name in own),
        "# Plain HTML that Leaf styles",
        "\n".join(
            f"- `{name}`: {registry[name]['description']}"
            for name in declared
            if name not in own
        ),
    ]
    if others := [
        package
        for package in cmd_package_list()["packages"]
        if not package["always"] and package["name"] not in record["packages"]
    ]:
        said += [
            "# Packages this page could add",
            "`leaf page init PAGE --package NAME ...` selects packages, naming every one "
            "the page keeps.",
            "\n".join(_package(package) for package in others),
        ]
    return said


def _package(package: dict) -> str:
    entries = ", ".join(f"`{name}`" for name in package["entries"])
    return f"- `{package['name']}`{f' ({entries})' if entries else ''}: {package['description']}"


def _named(names, registry, record, layer, page_dir) -> list[str]:
    said, shown = [], set()
    for name in dict.fromkeys(names):
        entries, note = registry, None
        packages = _packages(layer)
        if name not in entries and name not in packages:
            package = _holder(name)
            added = {**record, "packages": [*record["packages"], package]}
            wider = selected_vocabulary(added, page_dir)
            entries, packages = {**registry, **wider.registry}, _packages(wider)
            note = f"From the `{package}` package, which this page doesn't select yet."
        if name in entries:
            said += _whole(name, entries, note, shown)
        else:
            said += _package_whole(name, packages[name], note)
    return said


def _packages(layer: LayerVocabulary) -> dict[str, tuple[Path, list[str]]]:
    """Each package the layer composes over the kernel, with what it says to each
    audience."""
    return {
        root.name: (
            root,
            [
                guide[root.name].strip()
                for guide in layer.instructions.values()
                if root.name in guide
            ],
        )
        for root in layer.roots[1:]
    }


def _package_whole(name: str, package: tuple[Path, list[str]], note) -> list[str]:
    root, guides = package
    declared = _entries(read_registry_declarations(root / "registry.json") or {})
    return [
        f"# The `{name}` package",
        *([note] if note else []),
        *guides,
        *(
            [f"It declares {', '.join(f'`{entry}`' for entry in declared)}."]
            if declared
            else []
        ),
    ]


def _holder(name: str) -> str:
    """The package this machine can select that is called `name` or declares it."""
    packages = selectable_packages()
    if name in packages:
        return name
    for package, root in packages.items():
        if name in (read_registry_declarations(root / "registry.json") or {}):
            return package
    raise Refused(
        f"no element, class or package is called {name!r}; `leaf page reference PAGE` "
        "prints the names"
    )


def _whole(name: str, registry: dict, note: str | None, shown: set[str]) -> list[str]:
    """An entry in full, then the contracts of the data it reads and the entries written
    inside it, less any in `shown`, since two elements can each hold the other."""
    if name in shown:
        return []
    shown.add(name)
    entry = registry[name]
    if name.startswith("$"):
        return [f"## `{name}`", _json(entry)]
    said = [f"## `{_signature(name, entry)}`", entry["description"]]
    if note:
        said.append(note)
    if instructions := entry.get("instructions"):
        said.append(instructions)
    said += _example(entry)
    if facts := [f"`{key}`" for key in entry if key not in SPOKEN]:
        said.append(f"It declares {', '.join(facts)}.")
    inputs = (entry.get("inputs") or {}).values()
    for contract in dict.fromkeys(bound["contract"] for bound in inputs):
        said += _contract(contract, registry["$data"]["contracts"][contract])
    for inner in _inside(name, registry):
        said += _whole(inner, registry, None, shown)
    return said


def _contract(name: str, contract: dict) -> list[str]:
    supplying = contract.get("instructions", {}).get("producer")
    return [
        f"## The `{name}` contract",
        contract["description"],
        *([supplying] if supplying else []),
        _json(contract["schema"]),
    ]


def _brief(name: str, registry: dict) -> str:
    entry = registry[name]
    heading = f"## `{_signature(name, entry)}`"
    if inside := _inside(name, registry):
        heading += " holding " + ", ".join(
            f"`{_signature(inner, registry[inner])}`" for inner in inside
        )
    opening = entry.get("instructions", "").split("\n\n")[0]
    return "\n".join(
        [heading, f"{entry['description']} {opening}".strip(), *_example(entry)]
    )


def _entries(registry: dict) -> list[str]:
    return [name for name in registry if not name.startswith("$")]


def _inside(name: str, registry: dict) -> list[str]:
    """The elements written only inside `name`."""
    return [
        inner
        for inner in _entries(registry)
        if name in registry[inner].get("owners", ())
    ]


def _example(entry: dict) -> list[str]:
    example = entry.get("example")
    return [f"```html\n{example.strip()}\n```"] if example else []


def _signature(name: str, entry: dict) -> str:
    """An element as its start tag, each optional attribute in brackets, and a class or
    selector as itself."""
    attributes = entry.get("attributes")
    if attributes is None:
        return name
    required = attributes.get("required", ())
    parts = []
    for attribute, schema in attributes.get("properties", {}).items():
        words = "|".join(str(word) for word in schema.get("enum", ()))
        part = f"{attribute}={words}" if words else attribute
        parts.append(part if attribute in required else f"[{part}]")
    return f"<{' '.join([name, *parts])}>"


def _json(value) -> str:
    return f"```json\n{json.dumps(value, ensure_ascii=False)}\n```"
