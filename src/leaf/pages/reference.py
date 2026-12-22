"""What `leaf page reference` prints: how to write the page a package selection gives.

An author runs it once, before writing, so with no entry named it is one read that
holds everything a first page needs: what each selected package is for, then every
element with its purpose, its attributes and an example to copy, then the packages the
page could add. It is Markdown, since the examples are HTML an author copies and JSON
would escape them.

An entry's `instructions` cover what an example can't show. They are most of the
registry's bulk and matter only to a page using that entry, so naming the entry prints
them. A `$` key or a data contract, which only a widget's author or a data source's
producer reads, prints as the registry's own JSON.
"""

import json
import re
from pathlib import Path

from leaf.base.locations import paths_same
from leaf.base.refusals import Refused
from leaf.base.schema import BUNDLED_PACKAGES, INSTRUCTIONS_DIR
from leaf.source.layer import selectable_packages, selected_vocabulary
from leaf.source.registry.storage import layer_record
from leaf.source.vocabulary import require_candidate


def cmd_reference(page_dir: Path, names: tuple[str, ...]) -> str:
    """The author's guide to the page's packages and elements, or the entries `names`
    gives in full."""
    registry = require_candidate(page_dir).registry
    record = layer_record(page_dir)
    assert record is not None
    instructions = selected_vocabulary(record, page_dir).instructions
    if names:
        return _named(
            {
                **registry["$data"]["contracts"],
                **registry,
                "$instructions": instructions,
            },
            names,
        )
    advice = instructions.get("author", {})
    return "\n\n".join(
        [
            *(f"# Package `{name}`\n\n{text.strip()}" for name, text in advice.items()),
            "# Elements",
            *(_element(name, registry[name]) for name in _elements(registry)),
            "# Packages this page could add\n\n" + _unselected(set(advice)),
        ]
    )


def _elements(registry: dict) -> list[str]:
    return [name for name in registry if not name.startswith("$")]


def _named(entries: dict, names: tuple[str, ...]) -> str:
    found = {name: _answering(entries, name) for name in names}
    if missing := [name for name, keys in found.items() if not keys]:
        raise Refused(
            f"no {', '.join(missing)} on this page; it has {', '.join(entries)}"
        )
    elements = _elements(entries)
    return "\n\n".join(
        _in_full(key, entries[key])
        if key in elements and "schema" not in entries[key]
        else f"## `{key}`\n```json\n{json.dumps(entries[key], ensure_ascii=False)}\n```"
        for key in dict.fromkeys(key for keys in found.values() for key in keys)
    )


def _answering(entries: dict, name: str) -> list[str]:
    """The keys `name` asks for: the entry of that name, or each selector it is a word
    of, as `img` is of `img, video, audio`."""
    if name in entries:
        return [name]
    return [key for key in entries if name in re.findall(r"[\w-]+", key)]


def _in_full(name: str, entry: dict) -> str:
    return "\n\n".join(filter(None, [_element(name, entry), entry.get("instructions")]))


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
