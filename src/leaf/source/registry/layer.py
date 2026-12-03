"""Layer registry composition: the kernel registry and each layer's declarations
merged into one vocabulary, and the facts stamped into it that its readers read.

Composing validates nothing; `registry.validation` does. A reader of a page reads its
layer's vocabulary merged and stamped, and Leaf validates the vocabulary wherever it
composes the layer's files (`layer._composition`). A layer's restatement of a kernel
fact is ignored (`merge_layer_declarations`), and `kernel_fact_advice` names it to
the layer's author."""

import json
from pathlib import Path

from leaf.base.findings import Finding
from leaf.base.state import KERNEL_REGISTRY, kernel_registry
from leaf.source.registry.contract import (
    MODULES,
    complete_declarations,
    module_paths,
    read_registry_declarations,
    registry_finding,
    stamp_decisions,
    stamp_grammars,
    stamp_retractions,
    stamp_states,
    stamp_words,
)

# The `$events` members a layer may restate; the rest are the kernel's.
LAYER_OWNED_EVENTS = frozenset({"handling", "answering"})
# The facts both runtimes read from the kernel registry, each whole and none from a
# layer (`registry.kernel`): Python and the browser (`runtime/state/kernel-facts.js`) both
# read the running Leaf's own copy, so a layer's change would reach neither.
KERNEL_FACTS = frozenset({"$passages", "$names", "$marks", "$authored"})
# Package-local metadata (`$package`), which describes one package for
# `leaf package list` rather than the composed layer, so merging skips it.
PACKAGE_METADATA = "$package"


def merge_layer_declarations(merged: dict, declarations: dict) -> None:
    """Fold one layer's top-level registry declarations into the merge.

    Every element declaration replaces the earlier one whole: a half-old, half-new
    declaration is no layer's. A $ declaration holds shared layer facts, so its members merge.
    A member that is itself a map merges by its own keys:
    $languages.paths is indexed by extension, and a layer adding `.svelte` must not
    silently drop every shipped extension with it. Scalar and list members replace
    whole — a names list is one statement. `$events` is the exception: every member
    but `handling` and `answering` is Leaf's fixed kernel transport contract and its
    `protocol`, which no layer changes; so is each of `KERNEL_FACTS`, whole.
    `PACKAGE_METADATA` (`$package`) describes one package rather than the composed
    layer and is skipped.

    Inside a map member the merge is JSON merge-patch: a later layer's value
    replaces the key, a new key joins, and `null` removes one — which is the
    only way a user can take an extension off `$languages.paths` without
    restating the whole map.
    """
    for name, entry in declarations.items():
        if name == PACKAGE_METADATA:
            continue
        earlier = merged.get(name)
        if not (name.startswith("$") and earlier is not None):
            merged[name] = entry
            continue
        if name in KERNEL_FACTS:
            continue
        if name == "$events":
            entry = {key: entry[key] for key in entry.keys() & LAYER_OWNED_EVENTS}
        combined = {**earlier, **entry}
        for key, value in entry.items():
            if isinstance(value, dict) and isinstance(earlier.get(key), dict):
                combined[key] = {
                    k: v for k, v in {**earlier[key], **value}.items() if v is not None
                }
        merged[name] = {k: v for k, v in combined.items() if v is not None}


def _canonical(value) -> str:
    return json.dumps(value, sort_keys=True)


def kernel_fact_advice(declarations: dict, path) -> list[Finding]:
    """Each kernel fact, or `$events` member a layer may not restate, that one layer's
    `declarations` give another value than the kernel's, naming the file `path`. The
    merge keeps the kernel's whatever the layer says, so this advises the layer's
    author rather than refusing the layer. Values compare as JSON, so that `true` or
    `1.0` is not taken for a protocol of 1."""
    kernel = kernel_registry()
    found = [
        registry_finding("fixed-kernel-fact", path, name=name)
        for name in sorted(declarations.keys() & KERNEL_FACTS)
        if name in kernel and _canonical(declarations[name]) != _canonical(kernel[name])
    ]
    events = declarations.get("$events") or {}
    found += (
        registry_finding("fixed-events", path, key=key)
        for key in sorted(events.keys() - LAYER_OWNED_EVENTS)
        if _canonical(events[key]) != _canonical(kernel["$events"].get(key))
    )
    return found


def merged_registry(packages: list[Path]) -> tuple[dict, str]:
    """The kernel registry's facts with each package's registry declarations merged
    over them, the module each declared element has among the packages' `widgets/`
    (`contract.MODULES`), each declaration's defaults written in
    (`contract.complete_declarations`), and the name a refusal gives the merge.

    Packages are additive at the top level; `merge_layer_declarations` holds the
    grain."""
    merged = {}
    merge_layer_declarations(merged, read_registry_declarations(KERNEL_REGISTRY))
    paths = []
    widgets = set()
    for package in packages:
        widgets.update(
            f"widgets/{module.name}" for module in (package / "widgets").glob("*.js")
        )
        path = package / "registry.json"
        if not path.is_file():
            continue
        paths.append(path)
        merge_layer_declarations(merged, read_registry_declarations(path))
    merged[MODULES] = module_paths(merged, widgets, "widgets")
    complete_declarations(merged)
    return merged, "merged registry (" + ", ".join(str(path) for path in paths) + ")"


def stamp_composition(registry: dict) -> dict:
    """Write into a validated vocabulary what its readers read rather than derive:
    `$decisions` (`registry.contract.stamp_decisions`) and `$states`
    (`registry.contract.stamp_states`), which the browser reads, and each declared
    attribute's words as its schema's `enum` (`registry.contract.stamp_words`), the
    grammar of each attribute naming what Leaf looks up as its `pattern`
    (`registry.contract.stamp_grammars`) and the attribute that takes back a
    whole-widget verb (`registry.contract.stamp_retractions`), which validation and an
    author reading the entry read.

    Each composition that ends in a vocabulary stamps it, `page init`'s layer and a
    page's own declarations over it, overwriting whatever a layer declared under
    these names. A reader's composition stamps a vocabulary its process hasn't
    validated (`layer.compose_vocabulary`), so a registry a package broke after
    `page init` may fail here instead of being refused as invalid.
    """
    stamp_decisions(registry)
    stamp_states(registry)
    stamp_words(registry)
    stamp_grammars(registry)
    stamp_retractions(registry)
    return registry
