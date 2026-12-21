"""A list of questions (`lf-group list`): each question's answers stand beside its words,
an answer moves nothing, and what the user answered outlasts a rewrite of the page."""

from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    leaf_page,
    open_page,
    resized,
    sending,
    stamp_page,
    undo,
    wait_for_revision,
)

LONG = "".join(f"<p>Outage {i} lasted {i} hours.</p>" for i in range(1, 30))


def question(name, title, premise, evidence=""):
    return f"""<lf-group id="{name}-q"><h3>{title}</h3><p>{premise}</p>{evidence}
      <lf-options id="{name}">
        <lf-option id="{name}-keep" label="Keep it"><strong>Keep it</strong> As today.</lf-option>
        <lf-option id="{name}-change" label="Change it"><strong>Change it</strong> By Monday.</lf-option>
      </lf-options></lf-group>"""


LIST = leaf_page(
    "Findings",
    '<h1>Findings</h1><lf-group id="findings" list><h2>Two to answer</h2>'
    + question("retry", "Retry for longer?", "31 shops lost updates.", LONG)
    + question("index", "Delete the index?", "It takes 1.9 GB.")
    + "</lf-group>",
)


def boxes(page, *selectors):
    return [page.locator(selector).bounding_box() for selector in selectors]


def test_a_question_s_answers_stand_beside_its_words_and_under_them_on_a_phone(
    browser, serve
):
    page = open_page(browser, serve(LIST))
    title, premise, answers = boxes(
        page, "#index-q > h3", "#index-q > p", "#index > lf-option:first-of-type"
    )
    assert answers["x"] > premise["x"] + premise["width"]
    # Answers taller than the words beside them leave the words together.
    assert premise["y"] - (title["y"] + title["height"]) < 4

    # The answers stay on screen while the evidence beside them is read to its end.
    page.locator("#retry-q > p").last.scroll_into_view_if_needed()
    expect(page.locator("#retry-change")).to_be_in_viewport(ratio=1)

    resized(page, 390, 844)
    evidence, answers = boxes(page, "#retry-q > p >> nth=-1", "#retry")
    assert answers["y"] >= evidence["y"] + evidence["height"]


def test_an_answer_in_a_list_moves_nothing_and_outlasts_a_rewrite(browser, serve):
    page = open_page(browser, live_url(serve(LIST)))
    page.locator("#index").scroll_into_view_if_needed()
    before = boxes(page, "#retry-q", "#index-q", "#index")
    with sending(page, "the answer"):
        page.locator("#index-keep").click()
    assert boxes(page, "#retry-q", "#index-q", "#index") == before

    rewritten = LIST.replace("It takes 1.9 GB.", "The month-end job reads it.")
    stamp_page(serve.page_dir, rewritten, "say who reads the index")
    wait_for_revision(page, 2)
    expect(page.locator("#index-q > p")).to_have_text("The month-end job reads it.")
    expect(page.locator("#index-keep")).to_have_attribute("selected", "")
    undo(page)
    expect(page.locator("#index-keep")).not_to_have_attribute("selected", "")
