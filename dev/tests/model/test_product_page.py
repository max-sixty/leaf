"""Developer tooling checks."""

import html
import json
import re

import pytest

from leaf_dev import corpus, declared_records, docs, prompts
from leaf_dev.example_data import catalog_sources, document_metadata, named_source
from leaf_dev.html_source import SourceDocument


def test_catalog_cards_name_the_packages_their_example_uses(tmp_path, monkeypatch):
    """A card names each bundled package whose element its example's markup uses."""
    source = named_source("examples")
    for example in catalog_sources():
        (tmp_path / example.name).write_text(example.read_text())
    (tmp_path / "review-a-plan.html").write_text(
        "<!doctype html><title>Plan</title><meta name=description content=Plan>"
        '<main><lf-diff id="d"></lf-diff><lf-timeline id="t"></lf-timeline></main>'
    )
    monkeypatch.setattr(docs, "EXAMPLES", tmp_path)
    composed = SourceDocument(docs.compose(source, source.read_text())).tree
    card = composed.select_one(
        'a.example-link[href="/examples/review-a-plan/"] .example-packages'
    )
    assert card is not None
    assert card.text == "diff · timeline"


def test_catalog_descriptions_follow_example_metadata(tmp_path, monkeypatch):
    """A page edit changes its catalog caption without editing the catalog.

    The catalog authors its selection, grouping and order; every builder composes
    each caption from its example's description, escaped as text.
    """
    source = named_source("examples")
    catalog = source.read_text()
    links = SourceDocument(catalog).tree.select("a.example-link")
    for example in catalog_sources():
        (tmp_path / example.name).write_text(example.read_text())
    changed = tmp_path / "review-a-plan.html"
    _, old = document_metadata(changed)
    description = 'Review a plan & choose <the next step> with "clear evidence".'
    changed.write_text(
        changed.read_text().replace(
            html.escape(old, quote=True), html.escape(description, quote=True)
        )
    )
    monkeypatch.setattr(docs, "EXAMPLES", tmp_path)
    composed = SourceDocument(docs.compose(source, catalog)).tree
    assert [link.attrs["href"] for link in composed.select("a.example-link")] == [
        link.attrs["href"] for link in links
    ]
    for link in composed.select("a.example-link"):
        _, expected = document_metadata(tmp_path / f"{docs.example_name(link)}.html")
        select_one_result = link.select_one(".example-description")
        assert select_one_result is not None
        assert select_one_result.text == expected
    select_one_result_2 = composed.select_one(
        'a[href="/examples/review-a-plan/"] .example-description'
    )
    assert select_one_result_2 is not None
    assert select_one_result_2.text == description


@pytest.mark.parametrize(
    ("slot", "copy"),
    [
        (
            '<nav class="sitenav" aria-label="Site"></nav>',
            '<nav class="sitenav" aria-label="Site"><a href="/">leaf</a></nav>',
        ),
        ('loading="lazy"', 'src="/media/0000000000000000.jpg" loading="lazy"'),
    ],
)
def test_a_composed_part_refuses_an_authored_copy(slot, copy):
    """A slot holding a copy of its owner's facts would go stale silently."""
    source = named_source("index")
    authored = source.read_text()
    assert slot in authored
    with pytest.raises(ValueError, match="composed from its owner"):
        docs.compose(source, authored.replace(slot, copy))


def test_internals_shows_each_prompt_as_leaf_writes_it():
    """The internals page shows every prompt `prompts.PROMPTS` renders, each in its own
    slot, with the text Leaf's function writes, escaped so it reads back exactly."""
    source = named_source("internals")
    tree = SourceDocument(docs.compose(source, source.read_text())).tree
    shown = {}
    for slot in tree.select("lf-text-document[data-prompt]"):
        text = slot.select_one("pre")
        assert text is not None
        shown[slot.attrs["data-prompt"]] = text.text
    assert shown == {name: render() for name, render in prompts.PROMPTS.items()}


def test_delivery_prompt_includes_kernel_handling_clauses_before_events():
    """The internals delivery prompt derives real kernel handling clauses and orders
    `handling` before `events`, matching `Delivery.batchData`."""
    rendered = prompts.PROMPTS["delivery"]()
    match = re.search(r"```json\n(.*?)\n```", rendered, re.DOTALL)
    assert match is not None
    payload = json.loads(match.group(1))
    [batch] = payload["batches"]
    assert isinstance(batch["handling"], dict)
    assert "h1" in batch["handling"]
    assert batch["events"]
    for event in batch["events"]:
        refs = event.get("handling") or []
        assert refs
        assert set(refs) <= set(batch["handling"])
    keys = list(batch.keys())
    assert keys.index("handling") < keys.index("events")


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


def test_every_example_keeps_its_own_names_in_the_corpus():
    """The daily tests drive every example on one page. An id or a page file's name that
    two examples share stops that page from building, so it fails here first, on the pull
    request that adds it."""
    inputs = corpus.sources()
    corpus.build(inputs)
    corpus.build_page(inputs)
