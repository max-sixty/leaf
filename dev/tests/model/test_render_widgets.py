"""Board, suggestion, ask, and widget composition tests."""

from leaf_dev import corpus as corpus_model
from leaf_dev.html_source import SourceDocument


def _head_inline_scripts(source: str) -> list[str]:
    return [
        script.text
        for script in SourceDocument(source).tree.select("head > script:not([src])")
    ]


def _style_blocks(source: str) -> list[tuple[dict, str]]:
    return [
        (dict(style.attrs), style.text)
        for style in SourceDocument(source).tree.select("style")
        if not style.closest("svg") and not style.closest("template")
    ]


def test_the_composed_corpus_carries_each_examples_head_modules():
    """A playground whose head module draws its samples, as the notification
    playground's does, runs inside the composed corpus because the corpus hoists every
    example's head script into its own head (`leaf_dev.corpus`). Each example's
    own page test runs the module; this holds the composition to carrying it."""
    composed = set(_head_inline_scripts(corpus_model.build(corpus_model.sources())))
    carried = 0
    for source in corpus_model.sources():
        for body in _head_inline_scripts(source.read_text()):
            assert body in composed, source.name
            carried += 1
    assert carried, "no example has a head script, so nothing was checked"


def test_the_composed_corpus_preserves_stylesheet_access():
    """Each source stylesheet keeps its declarations and its attributes, such as
    `data-controls`, when the corpus hoists it into its tab's `@scope`; a leading
    `@import`, which `@scope` can't hold, stays in a sheet of its own."""
    composed = _style_blocks(corpus_model.build(corpus_model.sources()))
    for source in corpus_model.sources():
        for attrs, css in _style_blocks(source.read_text()):
            lines = css.strip().splitlines()
            imports = [
                line.strip() for line in lines if line.strip().startswith("@import")
            ]
            rules = "\n".join(
                line for line in lines if not line.strip().startswith("@import")
            ).strip()
            carrying = [
                item_css for item_attrs, item_css in composed if item_attrs == attrs
            ]
            assert any(
                item_css.strip().startswith(f"@scope (#corpus-{source.stem})")
                and rules in item_css
                for item_css in carrying
            ), source.name
            for statement in imports:
                assert any(
                    statement in item_css and "@scope" not in item_css
                    for item_css in carrying
                ), (source.name, statement)
