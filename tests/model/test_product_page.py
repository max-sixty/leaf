"""Python-owned product-page builders (`leaf_dev.docs` and `leaf_dev.corpus`)."""

from leaf.source.structure import SourceDocument
from leaf_dev import corpus, declared_records, docs
from leaf_dev.example_data import named_source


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
