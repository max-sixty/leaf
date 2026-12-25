"""Whole journeys through a served page, with the helpers several of them share."""

from browser.threads import open_panel_thread
from playwright.sync_api import expect
from render_harness import (
    PANEL,
    close_panel_menu,
    open_threads,
    panel_menu,
    panel_settled,
    panel_view,
    show_resolved,
)

from leaf.log import event_log as events_model


def listed_threads(page):
    """The keys of every thread the panel's Threads view lists, the open ones and then
    those under Resolved; Threads is put away after."""
    open_threads(page)
    if page.locator(f"{panel_view('threads')} .lf-fp-settled").count():
        show_resolved(page)
    keys = page.locator(f"{panel_view('threads')} .lf-fp-thread").evaluate_all(
        "rows => rows.map(row => row.dataset.lfKey)"
    )
    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)
    return keys


def detached_threads(page, thread_ids):
    """Which of `thread_ids` the panel's view of the thread quotes as detached from
    the page: its quote stands but names words the page no longer holds."""
    detached = set()
    for thread_id in thread_ids:
        view = open_panel_thread(page, thread_id)
        expect(view).to_be_visible()
        if view.locator(".lf-thread-quote-head[data-lf-detached]").count():
            detached.add(thread_id)
    if page.locator(PANEL).get_attribute("data-lf-open") is not None:
        page.locator(".lf-fp-close").click()
        panel_settled(page, open=False)
    return detached


def first_thread_head(page, page_dir):
    """The head of the first thread's view in the panel, opened for it: the words the
    thread quotes and where they stand."""
    first = next(
        event["id"]
        for event in events_model.read_events(page_dir)
        if event["kind"] == "comment"
    )
    return open_panel_thread(page, first).locator(".lf-thread-quote-head")


def expect_showing(page, version):
    """The Leaf menu names the version the page shows on its Versions row; read it
    and put the menu away."""
    expect(
        panel_menu(page).locator('.lf-fp-item[data-lf-row="versions"]')
    ).to_contain_text(f"v{version}")
    close_panel_menu(page)


def _field_values(playground):
    return playground.evaluate("""root => {
      const values = {};
      const controls = [...root.querySelectorAll('input[name], select[name], textarea[name]')]
        .filter(el => el.form && root.contains(el.form));
      for (const el of controls) {
        const name = el.name;
        if (el.type === 'checkbox') values[name] = el.checked;
        else if (el.type === 'radio') { if (el.checked) values[name] = el.value; }
        else if (el.type === 'range' || el.type === 'number')
          values[name] = el.value === '' ? null : Number(el.value);
        else values[name] = el.value;
      }
      return values;
    }""")
