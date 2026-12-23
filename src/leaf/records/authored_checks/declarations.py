"""What an author's own registry declarations advise.

Composition refuses only what breaks the vocabulary (`registry.validation`). What a
layer's own declarations do that works but may not be what their author meant, such
as a restated kernel fact, is advice only that author can act on: `declaration_advice`
reads it, and the commands that check what an author wrote report it, `package check`
for a package, `page init` for the packages it selects, and `page check` for a page's
own declarations. Composition itself, which every reader of a page runs, reports
nothing.
"""

from collections.abc import Sequence

from leaf.base.findings import Finding
from leaf.source.package import Package
from leaf.source.registry.contract import (
    is_element_name,
    package_declarations,
)
from leaf.source.registry.layer import kernel_fact_advice
from leaf.source.registry.validation import event_clause_advice
from leaf.source.registry.widgets import widget_advice


def layer_advice(packages: Sequence[Package], registry: dict) -> list[Finding]:
    """What each of a layer's `packages` advises of its own `registry.json`
    (`declaration_advice`), in `registry`, the stamped vocabulary they compose. A
    page's own declarations are not among them: its check reads them
    (`source.source_advice`)."""
    return [
        finding
        for package in packages
        for finding in declaration_advice(
            package_declarations(package), registry, package.root / "registry.json"
        )
    ]


def declaration_advice(declarations: dict, registry: dict, path) -> list[Finding]:
    """What one package's or the page's own `declarations`, read from `path`, advise
    their author in the stamped vocabulary `registry` they compose: each kernel fact
    they restate (`registry.layer.kernel_fact_advice`), each clause for an event kind
    there isn't (`registry.validation.event_clause_advice`), and of each element they
    declare, what its declaration leaves an instance to supply
    (`registry.widgets.widget_advice`)."""
    found = [
        *kernel_fact_advice(declarations, path),
        *event_clause_advice(declarations, registry, path),
    ]
    for tag in declarations:
        if is_element_name(tag) and tag in registry:
            found += widget_advice(tag, registry, path)
    return found
