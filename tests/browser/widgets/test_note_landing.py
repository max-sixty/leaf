"""Docked note fragment landings: following `#note-id` keeps the annotated source
line above `<lf-diff-note>` and `<lf-code>` `<lf-note>` visible below sticky headers,
including wrapped multi-row lines and horizontal-scroll diffs."""

from playwright.sync_api import expect
from render_harness import leaf_page, open_page, scroll_settled

from leaf.source.render_checks import rendered

LONG_SIGNATURE = (
    "def reconcile_order_settlement_batch("
    "tenant_id: str, warehouse_region: str, ledger_cursor: str, "
    "max_retry_attempts: int = 3, include_pending_holds: bool = False"
    ") -> dict[str, int]:"
)


def _long_patch(path: str, wrapped_at: int, *, total: int = 80) -> str:
    body = "\n".join(
        f"+{LONG_SIGNATURE}" if n == wrapped_at else f" step_{n} = {n}"
        for n in range(1, total + 1)
    )
    return (
        f"diff --git a/{path} b/{path}\n"
        f"--- a/{path}\n"
        f"+++ b/{path}\n"
        f"@@ -1,{total - 1} +1,{total} @@\n"
        f"{body}\n"
    )


def _long_code(wrapped_at: int, *, total: int = 80) -> str:
    return "\n".join(
        LONG_SIGNATURE if n == wrapped_at else f"step_{n} = {n}"
        for n in range(1, total + 1)
    )


def _jump_and_measure(page, jump_id: str, note_id: str, holder: str, *, diff: bool):
    page.evaluate("() => window.scrollTo(0, 0)")
    scroll_settled(page)
    page.locator(f"#{jump_id}").click()
    expect(page.locator(f"#{note_id}")).to_be_focused()
    scroll_settled(page)
    rendered(page)
    return page.evaluate(
        """([noteId, holderSel, isDiff]) => {
          const note = document.getElementById(noteId);
          const line = note.closest(holderSel).previousElementSibling;
          const diff = isDiff ? note.closest('lf-diff') : null;
          const summary = diff?.querySelector('details > summary') ?? null;
          return {
            summary: summary ? summary.getBoundingClientRect().toJSON() : null,
            line: line.getBoundingClientRect().toJSON(),
            note: note.getBoundingClientRect().toJSON(),
            lineHeight: parseFloat(getComputedStyle(line).lineHeight),
            scrolls: diff?.querySelector('code[data-code]')?.dataset.lfScrolls ?? null,
            viewportHeight: window.innerHeight,
          };
        }""",
        [note_id, holder, diff],
    )


def test_fragment_landing_on_docked_notes_keeps_annotated_line_in_view(browser, serve):
    """Jumping to `#note-id` on a docked `<lf-diff-note>` (wrapped or scrolled) or
    `<lf-code>` `<lf-note>` lands with the annotated source line fully visible above
    the note and clear of sticky headers."""
    wrapped_patch = _long_patch("orders/service.py", 48)
    scrolled_patch = _long_patch("orders/wide.py", 48)
    code_source = _long_code(42)

    body = (
        '<h1 id="top">Note landing</h1>'
        '<nav id="jumps">'
        '<a id="jump-diff-wrapped" href="#diff-wrapped-note">Wrapped diff note</a> '
        '<a id="jump-diff-scroll" href="#diff-scroll-note">Scrolled diff note</a> '
        '<a id="jump-code-wrapped" href="#code-wrapped-note">Wrapped code note</a>'
        "</nav>"
        f'<lf-diff id="wrapped-diff"><script type="text/plain">\n{wrapped_patch}</script>'
        '<lf-diff-note id="diff-wrapped-note" file="orders/service.py" side="new" at="48">'
        "Keep the signature in view when landing on this remark."
        "</lf-diff-note></lf-diff>"
        f'<lf-diff id="scrolled-diff" overflow="scroll">'
        f'<script type="text/plain">\n{scrolled_patch}</script>'
        '<lf-diff-note id="diff-scroll-note" file="orders/wide.py" side="new" at="48">'
        "Horizontal-scroll mode still clears the pinned file header."
        "</lf-diff-note></lf-diff>"
        f'<lf-code id="wrapped-code"><pre>{code_source}</pre>'
        '<lf-note id="code-wrapped-note" at="42">'
        "Keep the wrapped code line above this note visible on fragment landing."
        "</lf-note></lf-code>"
        '<p id="tail" style="margin-block-start: 60vh">End of document.</p>'
    )
    url = serve(leaf_page("Docked note landing", body), packages=("diff",))
    page = open_page(browser, url)
    expect(page.locator("#wrapped-diff[data-lf-rendered]")).to_have_count(1)
    expect(page.locator("#scrolled-diff[data-lf-rendered]")).to_have_count(1)
    expect(page.locator("#wrapped-code[data-lf-rendered]")).to_have_count(1)

    wrapped_diff = _jump_and_measure(
        page, "jump-diff-wrapped", "diff-wrapped-note", ".lf-diff-note-outlet", diff=True
    )
    assert wrapped_diff["summary"]["bottom"] > 0, wrapped_diff
    assert wrapped_diff["line"]["height"] > 1.5 * wrapped_diff["lineHeight"], (
        f"expected wrapped multi-row line for non-vacuous check: {wrapped_diff}"
    )
    assert wrapped_diff["line"]["top"] >= wrapped_diff["summary"]["bottom"], (
        f"annotated wrapped diff line clipped behind sticky header: {wrapped_diff}"
    )
    assert wrapped_diff["note"]["bottom"] <= wrapped_diff["viewportHeight"], (
        f"diff note fell below viewport: {wrapped_diff}"
    )

    scrolled_diff = _jump_and_measure(
        page, "jump-diff-scroll", "diff-scroll-note", ".lf-diff-note-outlet", diff=True
    )
    assert scrolled_diff["scrolls"] == "across", scrolled_diff
    assert scrolled_diff["summary"]["bottom"] > 0, scrolled_diff
    assert scrolled_diff["line"]["top"] >= scrolled_diff["summary"]["bottom"], (
        f"annotated scrolled diff line clipped behind sticky header: {scrolled_diff}"
    )
    assert scrolled_diff["note"]["bottom"] <= scrolled_diff["viewportHeight"], (
        f"scrolled diff note fell below viewport: {scrolled_diff}"
    )

    wrapped_code = _jump_and_measure(
        page, "jump-code-wrapped", "code-wrapped-note", ".lf-code-note", diff=False
    )
    assert wrapped_code["line"]["height"] > 1.5 * wrapped_code["lineHeight"], (
        f"expected wrapped multi-row code line for non-vacuous check: {wrapped_code}"
    )
    assert wrapped_code["line"]["top"] >= 0, (
        f"annotated wrapped code line clipped above viewport: {wrapped_code}"
    )
    assert wrapped_code["note"]["bottom"] <= wrapped_code["viewportHeight"], (
        f"code note fell below viewport: {wrapped_code}"
    )
