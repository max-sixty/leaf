"""An attributed inventory of a page, without a quality score or a validation gate.

Source facts come from the same parsed document and captured resource graph as
delivery. CSS bytes are UTF-8 CSS text (HTML-decoded for style attributes); rules
count qualified and at-rules, including nested rules, and declarations include
custom properties. Files count
once, even when several documents or widgets use them. Inline CSS belongs to its
document, with sample children named separately. Selected-layer CSS stays separate
from page CSS. The vocabulary names the widgets whose modules the page
supplies. JavaScript bytes include executable inline scripts and captured files,
including downloads; no byte count implies execution. JavaScript is not parsed for
strings that might become CSS. Words are the page's text reading
(`passages.page_passages`), counted in blocks of a sentence or more, so a table
of short cells, a heading or code costs those counts nothing, while a table cell that
holds paragraphs counts as they would. They split into those a reader sees on arrival
and those a closed `<details>`, `hidden` or a popover holds, so collapsed supporting
material, such as a quoted source or a gloss's explanation, costs the shown count
nothing. The words a reader sees on arrival in shorter blocks, such as headings,
labels and short cells, are counted apart, so a page of tables shows its size beside
its prose.

This is a static source inventory, not network transfer or CSS coverage. Styles made
by JavaScript, including widget template strings, are outside it. Browser views
retain their own revision, viewport and freshness; only a matching artifact digest
lets one describe the inspected source. Inspection never activates the candidate,
opens a browser, alters a disclosure, or makes a measurement a pass/fail verdict.
Revision comparisons name changed captured sources and metric deltas. The revision
directories retain the files for an author who needs their full text diff.
"""

import json
from itertools import pairwise
from pathlib import Path

import turbohtml

from leaf.base.files import latest_revision, list_revisions
from leaf.base.leases import page_locked
from leaf.base.refusals import Refused
from leaf.serving.user_views import compact_user_views, read_user_views
from leaf.source.passages import page_passages
from leaf.source.registry.contract import MODULES
from leaf.source.resource_urls import resolve_dependency
from leaf.source.revision_artifact import (
    RevisionArtifact,
    capture_artifact,
    read_artifact,
    read_revision,
    resource_dependencies,
)
from leaf.source.runtime_selection import executing
from leaf.source.structure import SourceDocument, links_with_rel, script_kind
from leaf.source.styles import (
    css_block,
    css_dependencies,
    css_stylesheet,
    css_syntax_errors,
)
from leaf.source.vocabulary import read_page_registry


def _css_counts(css: str, *, inline=False) -> dict:
    counts = {
        "bytes": len(css.encode("utf-8")),
        "rules": 0,
        "declarations": 0,
        "inline_styles": int(inline),
        "important": 0,
    }

    def walk(nodes):
        for node in nodes:
            if node.type == "declaration":
                counts["declarations"] += 1
                counts["important"] += int(node.important)
            elif node.type in {"qualified-rule", "at-rule"}:
                counts["rules"] += 1
                if node.content is not None:
                    walk(css_block(node.content))

    walk(css_block(css) if inline else css_stylesheet(css))
    return counts


# A block shorter than a short sentence, such as a heading, a label or a table cell
# holding a value, is scanned rather than read, so its words count apart.
_SENTENCE = 12


def _words(artifact: RevisionArtifact) -> dict:
    """The words of the page's text reading that sit in blocks of a sentence or more:
    `shown` on arrival, and `collapsed` in a closed `<details>`, other than its
    `<summary>`, under `hidden` or in a popover; and `scanned`, those on arrival in
    shorter blocks."""
    markup = artifact.html.decode("utf-8")

    def prose(*, arrival: bool) -> tuple[int, int]:
        """The words in blocks of a sentence or more, and those in shorter blocks."""
        document = SourceDocument(markup)
        # Code is the subject shown as it is, so it isn't counted. A widget's content
        # keeps its own reading, since a `<pre>` there can hold its data or Markdown body.
        for element in document.tree.select("pre"):
            if not any(
                getattr(ancestor, "tag", None) in artifact.registry
                for ancestor in element.ancestors
            ):
                element.extract()
        collapsed = document.tree.select("details:not([open]), [hidden]")
        for element in collapsed if arrival else ():
            if element.tag != "details" or "hidden" in element.attrs:
                element.extract()
                continue
            for child in element.children:
                if not (
                    isinstance(child, turbohtml.Element) and child.tag == "summary"
                ):
                    child.extract()
        # A popover's words, such as a gloss's explanation, count as collapsed: the
        # reading of everything moves each popover out of its sentence into a block of
        # its own, so its words count as a block and the sentence's as it shows them.
        body = None if arrival else document.tree.select_one("body")
        while body and (popover := document.tree.select_one("[popover]")):
            del popover.attrs["popover"]
            body.append(popover)
            popover.wrap(turbohtml.Element("div"))
        reading = page_passages(document, artifact.registry)
        cuts = [0, *(cut + 1 for cut in sorted(reading.breaks)), len(reading.text) + 1]
        counts = [len(reading.text[a : b - 1].split()) for a, b in pairwise(cuts)]
        read = sum(count for count in counts if count >= _SENTENCE)
        return read, sum(counts) - read

    shown, scanned = prose(arrival=True)
    return {
        "shown": shown,
        "collapsed": prose(arrival=False)[0] - shown,
        "scanned": scanned,
        "coverage": [
            f"shown and collapsed count words in blocks of {_SENTENCE} or more, such as paragraphs and table cells or list items that hold sentences; scanned counts the words shown on arrival in shorter blocks, such as headings, labels and short cells.",
            "Code in a <pre> isn't counted, nor are a widget's drawn labels and data notation.",
            "A widget that hides content, such as a view holder's other tabs, counts it as shown.",
        ],
    }


def inspect_artifact(artifact: RevisionArtifact, revision: int | None) -> dict:
    """Read static source facts for the exact artifact a caller names."""
    document = SourceDocument(artifact.html.decode("utf-8"))
    sources = []
    scripts: list[dict] = []
    pending = []
    # The layer the revision selects is the serving Leaf's, not captured, but its
    # files are what the page runs beside its own.
    execution = executing(artifact)

    def add_source(css, path, line, kind, owner, documents):
        sources.append(
            {
                "path": path,
                "line": line,
                "kind": kind,
                "owner": owner,
                "documents": documents,
                **_css_counts(css, inline=kind == "inline"),
                # The person reading About this page reads what the sheet holds,
                # not the guarantee a refusal tells the agent it keeps.
                "syntax_errors": [
                    finding.json() | {"text": finding.said}
                    for finding in css_syntax_errors(
                        css, f"{path}:{line}", kind == "inline"
                    )
                ],
            }
        )

    documents = [("index.html", document)]
    for name, authored in documents:
        documents.extend(
            (f"{name}#{sample['attrs']['id']}", sample["document"])
            for sample in authored.samples
        )
        authoring = authored.authoring
        for script in authoring.inline_scripts:
            if script_kind(script["attrs"]) not in {"module", "classic"}:
                continue
            body = script["body"].encode("utf-8")
            scripts.append(
                {
                    "path": "index.html",
                    "line": script["line"],
                    "kind": "script",
                    "owner": "page",
                    "documents": [name],
                    "bytes": len(body),
                }
            )
        for sheet in authoring.style_blocks:
            add_source(
                sheet["css"], "index.html", sheet["line"], "style", "page", [name]
            )
            for specifier in css_dependencies(sheet["css"], "/index.html"):
                pending.append((resolve_dependency(specifier, "/index.html"), name))
        for inline in authoring.inline_styles:
            add_source(
                inline["style"], "index.html", inline["line"], "inline", "page", [name]
            )
            for specifier in css_dependencies(
                inline["style"], "/index.html", declarations=True
            ):
                pending.append((resolve_dependency(specifier, "/index.html"), name))
        for link in links_with_rel(authoring.links, "stylesheet"):
            href = link["attrs"].get("href", "")
            pending.append((resolve_dependency(href, "/index.html"), name))

    page_widgets = [
        {"tag": tag, "path": path}
        for tag, path in execution.registry[MODULES].items()
        if path.startswith("page/")
    ]

    # Each set of readers is also the stylesheet's `documents`. The walk fills the sets
    # before the report orders them.
    sheets = {}
    for path in sorted(execution.layer.files.keys() | artifact.resources.keys()):
        resource = artifact.resources.get(path) or execution.resources[path]
        owner = "page" if path.startswith("/page/") else "layer"
        if resource.mime == "application/javascript":
            scripts.append(
                {
                    "path": path.lstrip("/"),
                    "line": 1,
                    "kind": "file",
                    "owner": owner,
                    "bytes": resource.size,
                }
            )
        if resource.mime != "text/css":
            continue
        data = resource.data
        readers = set()
        add_source(
            data.decode("utf-8"), path.lstrip("/"), 1, "stylesheet", owner, readers
        )
        sheets[path] = readers, resource_dependencies(path, data, resource.mime)

    while pending:
        path, name = pending.pop()
        if path not in sheets:
            continue
        readers, dependencies = sheets[path]
        if name not in readers:
            readers.add(name)
            pending.extend((target, name) for target in dependencies)

    for source in sources:
        source["documents"] = sorted(source["documents"])

    def total(owner):
        return {
            key: sum(source[key] for source in sources if source["owner"] == owner)
            for key in _css_counts("")
        }

    def script_total(owner):
        owned = [script for script in scripts if script["owner"] == owner]
        return {
            "bytes": sum(script["bytes"] for script in owned),
            "inline_scripts": sum(script["kind"] == "script" for script in owned),
            "files": sum(script["kind"] == "file" for script in owned),
        }

    return {
        "basis": {
            "revision": revision,
            "source_digest": document.digest,
            "artifact_digest": artifact.digest,
        },
        "css": {
            "page": total("page"),
            "layer": total("layer"),
            "sources": sources,
            "coverage": [
                "Static authored CSS and captured stylesheet files; each file counts once.",
                "JavaScript-generated styles and remote stylesheets are not counted.",
                "Layer totals describe the selected layer's stylesheet files, not bytes loaded by this view.",
                *(
                    [
                        "CSS syntax errors are listed with their sources; counts include only parsed rules and declarations."
                    ]
                    if any(source["syntax_errors"] for source in sources)
                    else []
                ),
            ],
        },
        "page_widgets": page_widgets,
        "javascript": {
            "page": script_total("page"),
            "layer": script_total("layer"),
            "sources": scripts,
            "coverage": [
                "Executable inline scripts and captured JavaScript files; each file counts once.",
                "These are source bytes, not transferred or executed bytes. The serving runtime and remote modules are not counted.",
                "JavaScript is not searched for strings that may become CSS.",
            ],
        },
        "words": _words(execution),
    }


def inspection_views(page_dir: Path, artifact_digest: str) -> dict:
    """Retained browser readings with exact source matching, independent of recency."""
    views = read_user_views(page_dir, latest_revision(page_dir))
    revisions = set(list_revisions(page_dir))

    def matches(revision):
        return (
            revision in revisions
            and read_revision(page_dir, revision).digest == artifact_digest
        )

    for view in views["tabs"]:
        view["matches_source"] = matches(view["revision"])
        if view["checks"] is not None:
            view["checks"]["matches_source"] = matches(view["checks"]["revision"])
    return views


def compare_artifacts(
    before: RevisionArtifact, after: RevisionArtifact
) -> dict[str, dict]:
    """Changed sources by path. The immutable bundle records every digest."""

    def files(artifact: RevisionArtifact):
        manifest = json.loads(artifact.manifest)
        return {
            "index.html": {"bytes": len(artifact.html), "digest": manifest["html"]},
            **{
                path.lstrip("/"): {
                    "bytes": artifact.resources[path].size,
                    "digest": record["digest"],
                }
                for path, record in manifest["resources"].items()
            },
        }

    old, new = files(before), files(after)
    return {
        path: {
            "path": path,
            "status": "added"
            if path not in old
            else "removed"
            if path not in new
            else "changed",
            "before": old.get(path),
            "after": new.get(path),
        }
        for path in sorted(old.keys() | new.keys())
        if old.get(path) != new.get(path)
    }


def cmd_inspect(
    page_dir: Path, revision: int | None = None, compare_to: int | None = None
) -> dict:
    """Inspect saved source, or an explicitly named captured revision.

    Compacts `views` with `compact_user_views` (recording omitted stale tabs
    under `omitted.stale_user_views`); `/api/inspect` calls `inspection_views`
    directly for the full retained records.
    """
    with page_locked(page_dir):
        if revision is not None:
            if revision not in list_revisions(page_dir):
                raise Refused(f"unknown revision r{revision}")
            artifact = read_artifact(page_dir, revision)
        else:
            document = SourceDocument(
                (page_dir / "index.html").read_bytes().decode("utf-8")
            )
            vocabulary = read_page_registry(page_dir)
            if vocabulary is None:
                raise Refused("page has no layer; run `leaf page init` first")
            artifact = capture_artifact(page_dir, document, vocabulary.registry)
        report = inspect_artifact(artifact, revision)
        report["views"], stale_user_views = compact_user_views(
            inspection_views(page_dir, artifact.digest)
        )
        if stale_user_views:
            report["omitted"] = {"stale_user_views": stale_user_views}
        if compare_to is not None:
            if compare_to not in list_revisions(page_dir):
                raise Refused(f"unknown revision r{compare_to}")
            previous = read_artifact(page_dir, compare_to)
            baseline = inspect_artifact(previous, compare_to)
            changes = compare_artifacts(previous, artifact)
            for reading, sign in ((baseline, -1), (report, 1)):
                for source in reading["css"]["sources"]:
                    if change := changes.get(source["path"]):
                        counts = change.setdefault(
                            "css_delta", dict.fromkeys(reading["css"]["page"], 0)
                        )
                        for key in counts:
                            counts[key] += sign * source[key]

            def delta(section):
                return {
                    owner: {
                        key: value - baseline[section][owner][key]
                        for key, value in report[section][owner].items()
                    }
                    for owner in ("page", "layer")
                }

            report["comparison"] = {
                "basis": baseline["basis"],
                "sources": list(changes.values()),
                "css": delta("css"),
                "javascript": delta("javascript"),
                "words": {
                    key: report["words"][key] - baseline["words"][key]
                    for key in ("shown", "collapsed", "scanned")
                },
                "coverage": "Source changes only. Browser views are not subtracted across rendering environments or interaction states.",
            }
        return report
