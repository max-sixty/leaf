"""`leaf_dev.render_probes.collect_page_errors` reads every document a page holds."""

from leaf_dev.render_probes import collect_page_errors


def test_uncaught_errors_keep_the_throw_site_in_each_document(browser):
    """Identical messages in separate documents must keep their distinct call sites."""
    page = browser.new_page()
    stacks: list[str] = []
    collect_page_errors(page, stacks)
    page.set_content('<iframe srcdoc="<p>Child</p>"></iframe>')
    for frame, function in (
        (page, "readCamera"),
        (page.frames[1], "readChildCamera"),
    ):
        with page.expect_event("pageerror"):
            frame.evaluate(
                f"setTimeout(function {function}() {{ throw Error('camera failed'); }}, 0)"
            )
    assert len(stacks) == 2, stacks
    assert all("camera failed" in stack for stack in stacks)
    assert "readCamera" in stacks[0], stacks
    assert "readChildCamera" in stacks[1], stacks
