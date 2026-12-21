"""The product pages are Leaf documents using the site's composed vocabulary."""

import json
import re
import shlex
from pathlib import Path

import click
from unidiff import PatchSet

from leaf.base.state import kernel_registry
from leaf.commands import cli as cli_model
from leaf.records.authored_checks.declarations import declaration_advice
from leaf.source.registry import validation as registry_validation
from leaf.source.registry.contract import complete_declarations
from leaf.source.registry.layer import stamp_composition
from leaf.source.registry.schema import check_schema
from leaf.source.structure import SourceDocument
from leaf.source.vocabulary import load_registry
from leaf_dev import declared_records, docs
from leaf_dev.docs import EXAMPLES, product_sources
from leaf_dev.example_data import named_source, published_sources
from leaf_dev.page_fixtures import authored_markup

ROOT = Path(__file__).parents[2]


def test_kernel_event_contracts_declare_closed_records():
    events = kernel_registry()["$events"]["kinds"]
    assert events
    envelope = {"id", "ts", "author", "kind", "seq"}
    for kind, contract in events.items():
        # A contract's other members classify the kind (`$events.description`).
        for member in ("record", "browser"):
            if member in contract:
                check_schema(contract[member])
        record = contract["record"]
        properties = record["properties"]
        assert record["type"] == "object"
        assert record["additionalProperties"] is False
        assert properties["kind"] == {"const": kind}
        assert envelope <= set(properties)
        assert envelope <= set(record["required"])


def test_docs_pages_leave_delivery_markup_to_leaf():
    for page in product_sources():
        text = page.read_text()
        assert 'href="/theme.css"' not in text, page.name
        assert 'src="/leaf.js"' not in text, page.name
        assert "Content-Security-Policy" not in text, page.name
        assert '<body class="site-page' in text, page.name


def test_every_published_source_says_what_its_page_is():
    """A search result and an unfurled link show the title and the description.

    The build composes the rest of a page's card from these two and refuses a page
    without them, so the failure this catches is one that would stop a deploy.
    """
    sources = [*product_sources(), *published_sources()]
    descriptions = {}
    for page in sorted(sources):
        parsed = SourceDocument(page.read_text())
        described = [
            meta["content"]
            for meta in parsed.authoring.named_metas
            if meta["name"] == "description"
        ]
        assert parsed.authoring.title.strip(), page.name
        assert len(described) == 1, page.name
        assert described[0].strip(), page.name
        descriptions[page.name] = described[0]
    # A description repeated across pages tells a user nothing about which one
    # they found, and search engines fold the duplicates together.
    assert len(set(descriptions.values())) == len(descriptions)


def links(name: str) -> set[tuple[str, str]]:
    """Each link one product source authors, as its target and its text."""
    tree = SourceDocument(named_source(name).read_text()).tree
    found = set()
    for link in tree.select("a[href]"):
        href = link.attrs["href"]
        assert isinstance(href, str)
        found.add((href, link.text))
    return found


def test_extending_lists_the_developer_galleries():
    extending = {href for href, _ in links("extending")}
    # The developer galleries are listed beside the bundled packages they show.
    assert {
        "/examples/feature-gallery/",
        "/examples/thread-panel-gallery/",
    } <= extending


def test_package_catalog_routes_every_optional_package_to_inspectable_content():
    tree = SourceDocument(named_source("extending").read_text()).tree
    cards = tree.select("a.package-card")
    bundled = {
        path.name
        for path in (ROOT / "packages").iterdir()
        if path.is_dir() and path.name != "default"
    }

    assert {card.attrs["data-package"] for card in cards} == bundled
    assert len(cards) == len(bundled)
    for card in cards:
        href = card.attrs["href"]
        assert isinstance(href, str)
        if href.startswith("/examples/"):
            assert href is not None
            assert href.endswith("/")
        else:
            source_prefix = "https://github.com/max-sixty/leaf/blob/main/"
            assert href.startswith(source_prefix)
            assert (ROOT / href.removeprefix(source_prefix)).is_file()


def test_package_tutorial_registry_entry_is_valid(page_dir):
    tree = SourceDocument(named_source("extending").read_text()).tree
    select_one_result = tree.select_one("#callout-registry")
    assert select_one_result is not None
    entry = json.loads(select_one_result.text)
    # As composing the tutorial's package completes each declaration.
    registry = complete_declarations(load_registry(page_dir) | entry)

    stamp_composition(
        registry_validation.validate_registry(registry, "package tutorial")
    )
    assert declaration_advice(entry, registry, "package tutorial") == []


def code_block(page: SourceDocument, block_id: str) -> str:
    """The text of one authored `lf-code`'s `<pre>`, as the widget reads it
    (lib/data-body.js, `bodyText`): leading blank lines, such as the one after the
    `<code>` naming its language, are the block's layout."""
    select_one_result_2 = page.tree.select_one(f"lf-code#{block_id} > pre")
    assert select_one_result_2 is not None
    return select_one_result_2.text.lstrip("\n")


def test_extending_shows_the_example_widget_as_the_page_runs_it():
    """Extending's "A widget that records a choice" reads a whole widget line by line and
    runs that widget beside the reading, from the package `docs/verdict`. Each file it
    shows is the file that runs, so its notes, which name lines, describe that file."""
    page = SourceDocument(named_source("extending").read_text())
    package = ROOT / "docs" / "verdict"
    for block_id, file in {
        "verdict-declaration": "registry.json",
        "verdict-module": "widgets/lf-verdict.js",
        "verdict-stylesheet": "defaults.css",
    }.items():
        shown = code_block(page, block_id).rstrip("\n")
        assert shown == (package / file).read_text().rstrip("\n"), file


def test_pr_walkthrough_excerpts_match_the_captured_patch():
    """Review evidence quotes the captured revision at its shown coordinates.

    Source excerpts and the inline orchestration hunk must agree with the same
    capture the complete patch widget presents, including their source locations.
    """
    source = named_source("pr-walkthrough").read_text()
    page = SourceDocument(source)
    manifest = json.loads((EXAMPLES / "pr-walkthrough.data.json").read_text())
    select_one_result_3 = page.tree.select_one("#pr-exact-patch")
    assert select_one_result_3 is not None
    patch_source = select_one_result_3.attrs["source"]
    capture = manifest["$captures"][patch_source]
    patch = PatchSet((EXAMPLES / capture["file"]).read_text())
    files = {file.path: file for file in patch}
    blocks = page.tree.select("lf-code")
    assert blocks
    for block in blocks:
        block_id = block.attrs["id"]
        label = page.tree.select_one(f"#{block_id}-source")
        assert label is not None
        select_one_result_4 = label.select_one("code")
        assert select_one_result_4 is not None
        path = select_one_result_4.text
        right = {
            line.target_line_no: line.value
            for hunk in files[path]
            for line in hunk
            if line.target_line_no is not None
        }
        numbers = []
        line_numbers = block.attrs["lines"]
        assert isinstance(line_numbers, str)
        for interval in line_numbers.split(","):
            bounds = [int(bound) for bound in interval.split("-")]
            numbers.extend(range(bounds[0], bounds[-1] + 1))
        assert numbers == sorted(set(numbers)), block_id
        select_one_result_5 = block.select_one("pre")
        assert select_one_result_5 is not None
        assert select_one_result_5.text.lstrip("\n") == "".join(
            right[n] for n in numbers
        ), block_id

    select_one_result_6 = page.tree.select_one("#pr-key-hunk pre")
    assert select_one_result_6 is not None
    inline = select_one_result_6.text.lstrip("\n")
    [shown] = PatchSet(inline)
    captured = files[shown.path]
    assert shown
    assert (shown.source_file, shown.target_file) == (
        captured.source_file,
        captured.target_file,
    )
    assert shown.patch_info == captured.patch_info
    for hunk in shown:
        assert str(hunk) in [str(candidate) for candidate in captured], shown.path


def test_every_command_the_docs_show_is_one_leaf_has():
    """A shown command is a promise the user will type it.

    A renamed subcommand is what quietly breaks that: a shown command is prose to every
    other gate here, so a stale one would go on being published indefinitely. The names are resolved against click's own tree rather than listed
    in this file, because a list here is a second copy of the command surface and goes
    stale the same way the page does.
    """

    def shown_in(tree):
        """Prompt lines inside a transcript, and the inline mentions in the prose."""
        for block in tree.select("pre"):
            yield from re.findall(r"^\$ +leaf +(.+)$", block.text, re.MULTILINE)
        for code in tree.select(":not(pre) > code"):
            if found := re.fullmatch(r"leaf +(.+)", code.text, re.DOTALL):
                yield found.group(1)

    shown = [
        (source.name, line)
        for source in product_sources()
        for line in shown_in(SourceDocument(authored_markup(source)).tree)
    ]
    assert len(shown) > 10, (
        f"only {len(shown)} leaf commands found in the docs — the sweep is reading "
        f"past them rather than checking them"
    )

    def named(tokens):
        """The subcommand path these tokens walk from the root Click group."""
        command, path = cli_model.cli, []
        for token in tokens:
            if not isinstance(command, click.Group):
                break
            sub = command.get_command(click.Context(command), token)
            if sub is None:
                break
            path.append(token)
            command = sub
        return path

    unknown = [
        f"{source}: leaf {line}"
        for source, line in shown
        if not named(shlex.split(line))
    ]
    assert not unknown, "these pages show commands leaf hasn't got:\n  " + "\n  ".join(
        unknown
    )


def test_data_structures_page_lists_every_declared_schema():
    """Each served definition, event kind and record gets an entry, and every link
    between entries lands on one."""
    source = named_source("data-structures")
    tree = SourceDocument(docs.compose(source, source.read_text())).tree
    entries = {entry.attrs["id"] for entry in tree.select("section.schema-entry")}
    registry = docs.read_json(docs.KERNEL_REGISTRY)["$events"]
    expected = {
        "served-state",
        "event-envelope",
        "interaction-batch",
        "record-draft",
        *(f"served-{name}" for name in docs.read_json(docs.SERVED_SCHEMA)["$defs"]),
        *(f"event-{kind}" for kind in registry["kinds"]),
        *(f"record-{kind}" for kind in declared_records()),
    }
    assert entries == expected
    targets = set()
    for link in tree.select('a[href^="#"]'):
        href = link.attrs["href"]
        assert isinstance(href, str)
        targets.add(href[1:])
    assert targets - entries <= {"events"}


def test_how_it_works_says_what_every_environment_harness_supports():
    """How it works' "Support by harness" has a row for each registered one."""
    from leaf.base.harness import HOOK_HARNESSES

    tree = SourceDocument(named_source("how-it-works").read_text()).tree
    rows = {
        row.attrs["data-harness"]
        for row in tree.select("table#harness-support-table tr[data-harness]")
    }
    assert rows == set(HOOK_HARNESSES)
