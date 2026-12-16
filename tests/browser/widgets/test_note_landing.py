"""Docked note fragment landings: following `#note-id` keeps the annotated source
line above `<lf-diff-note>` and `<lf-code>` `<lf-note>` visible below sticky headers
at any wrap count, from desktop through narrow phone viewports."""

from playwright.sync_api import expect
from render_harness import leaf_page, open_page, resized, scroll_settled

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


def _jump_and_measure(page, jump_id: str, note_id: str, holder: str):
    page.evaluate("() => window.scrollTo(0, 0)")
    page.locator(f"#{jump_id}").click()
    expect(page.locator(f"#{note_id}")).to_be_focused()
    scroll_settled(page)
    rendered(page)
    return page.evaluate(
        """([noteId, holderSel]) => {
          const note = document.getElementById(noteId);
          const line = note.closest(holderSel).previousElementSibling;
          const diff = note.closest('lf-diff');
          const summary = diff?.querySelector('details > summary') ?? null;
          return {
            summary: summary ? summary.getBoundingClientRect().toJSON() : null,
            line: line.getBoundingClientRect().toJSON(),
            note: note.getBoundingClientRect().toJSON(),
            lineHeight: parseFloat(getComputedStyle(line).lineHeight),
            scrolls: diff?.querySelector('code[data-code]')?.dataset.lfScrolls ?? null,
            ariaDetails: line.getAttribute('aria-details'),
            viewportHeight: window.innerHeight,
          };
        }""",
        [note_id, holder],
    )


def test_fragment_landing_on_docked_notes_keeps_annotated_line_in_view(browser, serve):
    """Jumping to `#note-id` on a docked `<lf-diff-note>` or `<lf-code>` `<lf-note>`
    lands with the annotated wrapped source line fully visible above the note and
    clear of sticky headers at both desktop and narrow phone viewports."""
    body = (
        '<h1 id="top">Note landing</h1>'
        '<nav id="jumps">'
        '<a id="jump-diff-wrapped" href="#diff-wrapped-note">Wrapped diff note</a> '
        '<a id="jump-code-wrapped" href="#code-wrapped-note">Wrapped code note</a>'
        "</nav>"
        f'<lf-diff id="wrapped-diff"><script type="text/plain">\n'
        f"{_long_patch('orders/service.py', 48)}</script>"
        '<lf-diff-note id="diff-wrapped-note" file="orders/service.py" side="new" at="48">'
        "Keep the signature in view when landing on this remark."
        "</lf-diff-note></lf-diff>"
        f'<lf-code id="wrapped-code"><pre>{_long_code(42)}</pre>'
        '<lf-note id="code-wrapped-note" at="42">'
        "Keep the wrapped code line above this note visible on fragment landing."
        "</lf-note></lf-code>"
        '<p id="tail" style="margin-block-start: 60vh">End of document.</p>'
    )
    url = serve(leaf_page("Docked note landing", body), packages=("diff",))
    page = open_page(browser, url)
    expect(page.locator("#wrapped-diff[data-lf-rendered]")).to_have_count(1)
    expect(page.locator("#wrapped-code[data-lf-rendered]")).to_have_count(1)

    for width, height, min_rows in ((1200, 900, 1.5), (390, 844, 5.0)):
        resized(page, width, height)

        wrapped_diff = _jump_and_measure(
            page, "jump-diff-wrapped", "diff-wrapped-note", ".lf-diff-note-outlet"
        )
        assert wrapped_diff["ariaDetails"] == "diff-wrapped-note", wrapped_diff
        assert wrapped_diff["scrolls"] == "across", wrapped_diff
        assert wrapped_diff["summary"]["bottom"] > 0, wrapped_diff
        assert wrapped_diff["line"]["height"] > min_rows * wrapped_diff["lineHeight"], (
            f"expected wrapped line at {width}x{height}: {wrapped_diff}"
        )
        assert wrapped_diff["line"]["top"] >= wrapped_diff["summary"]["bottom"], (
            f"annotated diff line clipped behind sticky header at {width}x{height}: {wrapped_diff}"
        )
        assert wrapped_diff["note"]["bottom"] <= wrapped_diff["viewportHeight"], (
            f"diff note fell below viewport at {width}x{height}: {wrapped_diff}"
        )

        wrapped_code = _jump_and_measure(
            page, "jump-code-wrapped", "code-wrapped-note", ".lf-code-note"
        )
        assert wrapped_code["ariaDetails"] == "code-wrapped-note", wrapped_code
        assert wrapped_code["line"]["height"] > min_rows * wrapped_code["lineHeight"], (
            f"expected wrapped code line at {width}x{height}: {wrapped_code}"
        )
        assert wrapped_code["line"]["top"] >= 0, (
            f"annotated code line clipped above viewport at {width}x{height}: {wrapped_code}"
        )
        assert wrapped_code["note"]["bottom"] <= wrapped_code["viewportHeight"], (
            f"code note fell below viewport at {width}x{height}: {wrapped_code}"
        )
