"""Board, suggestion, ask, and widget composition tests."""

from leaf.source.structure import SourceDocument
from leaf_dev import corpus as corpus_model


def test_the_composed_corpus_carries_each_examples_head_modules():
    """A playground whose head module draws its samples, as the notification
    playground's does, runs inside the composed corpus because the corpus hoists every
    example's head script into its own head (`leaf_dev.corpus`). Each example's
    own page test runs the module; this holds the composition to carrying it."""
    composed = {
        script["body"]
        for script in SourceDocument(
            corpus_model.build(corpus_model.sources())
        ).authoring.inline_scripts
        if script["patch_region"] == "head"
    }
    carried = 0
    for source in corpus_model.sources():
        for script in SourceDocument(source.read_text()).authoring.inline_scripts:
            if script["patch_region"] == "head":
                assert script["body"] in composed, source.name
                carried += 1
    assert carried, "no example has a head script, so nothing was checked"


def test_the_composed_corpus_preserves_stylesheet_access():
    """Each source stylesheet keeps its declarations and its attributes, such as
    `data-controls`, when the corpus hoists it into its tab's `@scope`; a leading
    `@import`, which `@scope` can't hold, stays in a sheet of its own."""
    composed = SourceDocument(
        corpus_model.build(corpus_model.sources())
    ).authoring.style_blocks
    for source in corpus_model.sources():
        for sheet in SourceDocument(source.read_text()).authoring.style_blocks:
            lines = sheet["css"].strip().splitlines()
            imports = [
                line.strip() for line in lines if line.strip().startswith("@import")
            ]
            rules = "\n".join(
                line for line in lines if not line.strip().startswith("@import")
            ).strip()
            carrying = [item for item in composed if item["attrs"] == sheet["attrs"]]
            assert any(
                item["css"].strip().startswith(f"@scope (#corpus-{source.stem})")
                and rules in item["css"]
                for item in carrying
            ), source.name
            for statement in imports:
                assert any(
                    statement in item["css"] and "@scope" not in item["css"]
                    for item in carrying
                ), (source.name, statement)
