"""The product pages are Leaf documents using the site's composed vocabulary."""

import json
import re
import shlex
from pathlib import Path

import click
from interact_support import leaf
from unidiff import PatchSet

from leaf.base.schema import DEFAULT_PACKAGE
from leaf.base.state import kernel_registry
from leaf.commands import cli as cli_model
from leaf.log import event_log as events_model
from leaf.records import event_contracts as event_contracts_model
from leaf.records import transaction as transaction_model
from leaf.source.registry.schema import check_schema
from leaf.source.structure import SourceDocument
from leaf_dev import corpus, declared_records, docs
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
        assert parsed.title, page.name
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


def test_extension_references_follow_the_concepts_they_explain():
    extending = {href for href, _ in links("extending")}
    assert {"#keys", "/internals/#event-log"} <= extending
    # The developer galleries are listed beside the bundled packages they show.
    assert {
        "/examples/feature-gallery/",
        "/examples/thread-panel-gallery/",
    } <= extending
    assert {("/extending/#keys", "registry"), ("#event-log", "event log")} <= links(
        "internals"
    )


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


def test_every_link_to_the_repository_names_what_this_tree_holds():
    """A page's link into Leaf's repository opens a file or folder that is there, so
    code that moves takes its links along."""
    prefix = re.compile(r"https://github\.com/max-sixty/leaf/(blob|tree)/main/([^#]*)")
    linked = [
        (kind, path)
        for name in ("how-it-works", "internals", "extending", "using")
        for href, _ in links(name)
        for kind, path in prefix.findall(href)
    ]
    assert linked
    for kind, path in linked:
        there = ROOT / path
        assert there.is_file() if kind == "blob" else there.is_dir(), path


def test_extending_declarations_are_valid(tmp_path):
    """Extending prints the declaration of the example package `docs/verdict`, and its
    data example passes `leaf package check` as printed."""
    tree = SourceDocument(named_source("extending").read_text()).tree
    verdict, data = (
        tree.select_one("#verdict-registry"),
        tree.select_one("#data-registry"),
    )
    assert verdict is not None and data is not None
    shipped = (ROOT / "docs" / "verdict" / "registry.json").read_text()
    assert json.loads(verdict.text) == json.loads(shipped)

    (tmp_path / "widgets").mkdir()
    (tmp_path / "registry.json").write_text(data.text)
    # The check reads that the tag has a module and runs none of it.
    (tmp_path / "widgets" / "lf-bars.js").write_text("export default null;\n")
    checked = leaf("package", "check", tmp_path)
    assert checked.exit_code == 0, checked.output
    assert json.loads(checked.output)["findings"] == []


# The event log is the internals page's "Event log" tab.
EVENT_LOG = named_source("internals")


def code_block(page: SourceDocument, block_id: str) -> str:
    """The text of one authored `lf-code`'s `<pre>`, as the widget reads it
    (lib/data-body.js, `bodyText`): leading blank lines, such as the one after the
    `<code>` naming its language, are the block's layout."""
    select_one_result_2 = page.tree.select_one(f"lf-code#{block_id} > pre")
    assert select_one_result_2 is not None
    return select_one_result_2.text.lstrip("\n")


def test_internals_shows_the_example_widget_as_the_page_runs_it():
    """The internals page's "Package interface" tab reads a whole widget line by line
    and runs that widget beside the reading, from the package `docs/verdict`. Each file
    the tab shows is the file that runs, so its notes, which name lines, describe that
    file."""
    page = SourceDocument(named_source("internals").read_text())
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


def shown_log(records: list[dict]) -> str:
    """Stored records as the event-log page prints them: each record's JSON as
    `leaf page events` writes it, broken before and after each object-valued field and
    before `id`, so a record reads in a few lines rather than one wide one. An
    object too long for one line puts each of its members on a line of its own,
    including nested state definitions and their detail schemas."""
    width = 96

    def field(key, value, indent=0):
        line = f"{json.dumps(key, ensure_ascii=False)}: {json.dumps(value, ensure_ascii=False)}"
        if not isinstance(value, dict) or len(line) + indent <= width:
            return line
        members = [field(k, v, indent + 2) for k, v in value.items()]
        return (
            f"{json.dumps(key, ensure_ascii=False)}: {{"
            + (",\n" + " " * (indent + 3)).join(members)
            + "}"
        )

    shown = []
    for record in records:
        groups, current = [], []
        for key, value in record.items():
            nested = isinstance(value, dict)
            if current and (nested or key == "id"):
                groups.append(current)
                current = []
            current.append(field(key, value))
            if nested:
                groups.append(current)
                current = []
        if current:
            groups.append(current)
        shown.append("{" + ",\n ".join(", ".join(group) for group in groups) + "}")
    return "\n".join(shown)


def test_how_it_works_shows_records_leaf_writes():
    """Each step of a comment shows the line it puts in the log, cut to a few fields
    with an ellipsis for the rest. The fields it does show are ones the kind declares,
    so a renamed or removed one fails here."""
    kinds = kernel_registry()["$events"]["kinds"]
    tree = SourceDocument(named_source("how-it-works").read_text()).tree
    lines = [node.text for node in tree.select("#exchange pre code")]
    assert len(lines) == 5
    for line in lines:
        record = json.loads(line.replace(", …}", "}").replace("[… ", "["))
        declared = kinds[record["kind"]]["record"]["properties"]
        assert record.keys() <= declared.keys(), line
        if "anchor" in record:
            assert record["anchor"].keys() <= declared["anchor"]["properties"].keys()


def test_the_event_log_page_shows_the_records_the_door_writes(page_dir):
    """The page's log was captured from its own sample driven in a browser. The
    commands it records go back through the append door on the same markup, and
    what the door stores now has to be what the page shows, `id` and `ts` aside.
    A changed field, meaning, or refusal fails here with the records to paste."""
    source = SourceDocument(EVENT_LOG.read_text())
    select_one_result_7 = source.tree.select_one("lf-sample#try-sample")
    assert select_one_result_7 is not None
    sample = select_one_result_7.inner_html
    (page_dir / "index.html").write_text(
        '<!doctype html><html lang="en"><head><title>Release question</title>'
        '<meta name="description" content="The sample."></head>'
        f"<body><main>{sample}</main></body></html>"
    )
    stamped = leaf("page", "stamp", page_dir, "--text", "v1")
    assert stamped.exit_code == 0, stamped.output

    shown_text = code_block(source, "captured-log")
    decoder, shown, at = json.JSONDecoder(), [], 0
    while shown_text[at:].strip():
        at += len(shown_text[at:]) - len(shown_text[at:].lstrip())
        record, at = decoder.raw_decode(shown_text, at)
        shown.append(record)
    assert [record["kind"] for record in shown] == ["action", "action", "undo", "undo"]

    # The browser's command: what it posts, before the door stamps anything.
    command_fields = (
        "kind",
        "revision",
        "widget",
        "verb",
        "detail",
        "says",
        "answered",
        "attempt",
    )
    ids = {}
    with transaction_model.PageTransaction(page_dir) as page:
        for record in shown:
            command = {k: record[k] for k in command_fields if k in record}
            if "undoes" in record:
                command["undoes"] = ids[record["undoes"]]
            accepted, _ = event_contracts_model.append_admitted(
                page, {**command, "author": "user"}
            )
            ids[record["id"]] = accepted["id"]
    stored = events_model.read_events(page_dir)[1:]
    # The shown ids and times stand in for the replay's own, which are fresh.
    comparable = [
        {
            **replayed,
            "id": record["id"],
            "ts": record["ts"],
            **({"undoes": record["undoes"]} if "undoes" in record else {}),
        }
        for replayed, record in zip(stored, shown, strict=True)
    ]
    assert comparable == shown, (
        "the door now stores these records; paste them into #captured-log:\n"
        + shown_log(comparable)
    )
    assert shown_text.rstrip("\n") == shown_log(shown)

    # Each note sits under the line that opens what it describes (lf-note's authoring
    # instruction), so it is placed by the record layout rather than by hand: pasted
    # records that shift the lines fail here with the lines to write instead.
    lines = shown_text.rstrip("\n").split("\n")
    starts = [n for n, line in enumerate(lines, 1) if line.startswith("{")]

    def last_line(record: int) -> int:
        return starts[record + 1] - 1 if record + 1 < len(starts) else len(lines)

    def line_of(record: int, key: str) -> int:
        """The line `key` opens in the `record`th shown record; `shown_log` starts a
        line at each object-valued field and at `id`."""
        [found] = [
            n
            for n in range(starts[record], last_line(record) + 1)
            if lines[n - 1].lstrip().startswith(f'"{key}": ')
        ]
        return found

    answered = next(
        n for n, record in enumerate(shown) if "answer" in record.get("meaning", {})
    )
    undo = next(n for n, record in enumerate(shown) if record["kind"] == "undo")
    expected = [
        starts[0],  # what the browser sent, from the record's first line
        line_of(0, "meaning"),  # stamped meaning, from the line that opens it
        line_of(0, "facts"),  # what the version said of what it names
        line_of(0, "id"),  # the minted id and seq
        line_of(answered, "answer"),  # the answer that record's meaning names
        starts[undo],  # the gesture an undo names, on its first line
    ]
    notes = source.tree.select("lf-code#captured-log > lf-note")
    assert '"answer": ' in lines[expected[4] - 1]
    positions = []
    for note in notes:
        position = note.attrs["at"]
        assert isinstance(position, str)
        positions.append(int(position))
    assert positions == expected, f"place #captured-log's notes at {expected}"


def test_the_event_log_page_quotes_the_registry():
    """The declaration the page annotates is `lf-options`' own, and each note stands
    at the line it explains."""
    source = SourceDocument(EVENT_LOG.read_text())
    entry = json.loads((DEFAULT_PACKAGE / "registry.json").read_text())["lf-options"]
    block = code_block(source, "options-verbs")
    shown = json.loads("{" + block + "}")
    assert shown == {"verbs": entry["verbs"], "awaits": entry["awaits"]}
    lines = block.splitlines()
    noted = []
    for note in source.tree.select("lf-code#options-verbs > lf-note"):
        position = note.attrs["at"]
        assert isinstance(position, str)
        noted.append(lines[int(position) - 1].strip())
    explained = [
        '"choose": ',
        '"record": ',
        '"words": ',
        '"answer": ',
        '"awaits": ',
        '"value": ',
        '"when": ',
        '"receipt": ',
    ]
    assert [line[: len(key)] for line, key in zip(noted, explained, strict=True)] == (
        explained
    ), noted


def test_every_command_the_docs_show_is_one_leaf_has():
    """A shown command is a promise the user will type it.

    The pages narrate the agent's half of the loop and `internals.html` shows
    it, and a renamed subcommand is what quietly breaks that: the transcript is prose
    to every other gate here, so a stale command would go on being published
    indefinitely. The names are resolved against click's own tree rather than listed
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
        """The subcommand path these tokens walk from the root Click group, or the
        root's own option they open with."""
        if any(tokens[0] in param.opts for param in cli_model.cli.params):
            return tokens[:1]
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


def test_the_harness_matrix_covers_every_environment_harness():
    """The internals page's Harnesses tab compares every registered environment
    harness."""
    from leaf.base.harness import HOOK_HARNESSES

    tree = SourceDocument(named_source("internals").read_text()).tree
    columns = {
        cell.attrs["data-harness"]
        for cell in tree.select("table#harness-support-table thead th[data-harness]")
    }
    assert columns == set(HOOK_HARNESSES)


def test_how_it_works_names_every_supported_agent():
    """Someone deciding whether to install Leaf finds the agent they use."""
    from leaf.base.harness import HOOK_HARNESSES

    tree = SourceDocument(named_source("how-it-works").read_text()).tree
    rows = {row.attrs["data-harness"] for row in tree.select("tr[data-harness]")}
    assert rows == set(HOOK_HARNESSES)


def test_every_example_keeps_its_own_names_in_the_corpus():
    """The daily tests drive every example on one page. An id or a page file's name that
    two examples share stops that page from building, so it fails here first, on the pull
    request that adds it."""
    inputs = corpus.sources()
    corpus.build(inputs)
    corpus.build_page(inputs)
