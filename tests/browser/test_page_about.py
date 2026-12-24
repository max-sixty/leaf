"""About this page names the page, its session and its Leaf, and copies each."""

from model_folds import leaf_page
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    allow_clipboard,
    copied_text,
    open_page,
    panel_control,
    stamp_page,
)


def about(page):
    return page.get_by_role("dialog", name="About this page", exact=True)


def test_about_copies_each_fact_and_leaves_the_page_as_it_was(browser, serve):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "About",
                '<h1 id="heading">About this page</h1>'
                '<details id="evidence"><summary>Evidence</summary><p>Kept closed</p>'
                '</details><p id="last">The page stays in place.</p>',
            ),
            packages=(),
        ),
    )
    allow_clipboard(page.context)
    standing = (
        "el => ({html:el.innerHTML,top:el.getBoundingClientRect().top,scroll:scrollY})"
    )
    before = page.locator("main").evaluate(standing)
    dialog = about(page)
    for _ in range(2):
        panel_control(page, "about").click()
        expect(
            dialog.get_by_role("button", name="Close About this page", exact=True)
        ).to_be_focused()

        version = dialog.get_by_label("Leaf version", exact=True)
        served = version.locator("dt", has_text="Runtime").locator("+ dd code")
        served.hover()
        runtime = version.get_by_role("button", name="Copy Runtime", exact=True)
        assert copied_text(runtime) == served.text_content()
        copied = copied_text(
            dialog.get_by_role("button", name="Copy Page version", exact=True)
        )
        assert copied.startswith("Page version")
        assert "revision: r1" in copied
        assert "t=" not in copied

        page.keyboard.press("Escape")
        expect(dialog).to_have_count(0)
        expect(page.locator(".lf-fp-leaf")).to_be_focused()
        assert page.locator("main").evaluate(standing) == before


def test_about_follows_a_revision_that_lands_while_it_stands(browser, serve):
    source = leaf_page("About", "<h1>Before</h1>")
    page = open_page(browser, live_url(serve(source, packages=())))
    panel_control(page, "about").click()
    dialog = about(page)
    revision = (
        dialog.get_by_label("Page version", exact=True)
        .locator("dt", has_text="Revision")
        .locator("+ dd")
    )
    expect(revision).to_have_text("r1")
    stamp_page(serve.page_dir, source.replace("Before", "After"), "Revised heading")
    expect(revision).to_have_text("r2")
    expect(
        dialog.get_by_role("button", name="Close About this page", exact=True)
    ).to_be_focused()


def test_about_closes_by_its_button_and_for_a_script(browser, serve):
    page = open_page(
        browser, serve(leaf_page("About", "<p>Body words.</p>"), packages=())
    )
    dialog = about(page)
    panel_control(page, "about").click()
    dialog.get_by_role("button", name="Close About this page", exact=True).click()
    expect(dialog).to_have_count(0)

    panel_control(page, "about").click()
    expect(dialog).to_be_visible()
    page.evaluate("() => document.querySelector('.lf-about-dialog').close()")
    expect(dialog).to_have_count(0)

    panel_control(page, "about").click()
    expect(dialog).to_be_visible()
