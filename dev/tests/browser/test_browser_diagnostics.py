"""Browser diagnostics retain the evidence available at the reporting boundary."""

import pytest
from playwright.sync_api import Error as PlaywrightError
from render_harness import (
    consume_browser_errors,
    judge_watches,
    take_browser_errors,
    watched,
)

from leaf_dev.render_probes import collect_page_errors


def _collect_errors(page):
    failures = []
    collect_page_errors(page, failures)
    return failures


@pytest.mark.parametrize("collector", [watched, _collect_errors])
def test_uncaught_errors_keep_the_throw_site_in_each_document(browser, collector):
    """Identical messages in separate documents must keep their distinct call sites."""
    page = browser.unwatched.new_page()
    stacks = collector(page)
    page.route(
        "https://diagnostics.test/**",
        lambda route: route.fulfill(
            content_type="text/html", body='<iframe srcdoc="<p>Child</p>"></iframe>'
        ),
    )
    page.goto("https://diagnostics.test/")
    child = page.frames[1]
    for frame, function in ((page, "readCamera"), (child, "readChildCamera")):
        with page.expect_event("pageerror"):
            frame.evaluate(
                f"setTimeout(function {function}() {{ throw Error('camera failed'); }}, 0)"
            )
    if collector is watched:
        errors = take_browser_errors(page)
        assert [error.code for error in errors] == ["page-exception"] * 2, errors
        stacks = [error.values["text"] for error in errors]
    assert len(stacks) == 2, stacks
    assert all("camera failed" in stack for stack in stacks)
    assert "readCamera" in stacks[0], stacks
    assert "readChildCamera" in stacks[1], stacks


def test_a_stack_location_does_not_consume_an_unrelated_error(browser):
    """A port or source line is evidence, never the reason an error is expected."""
    page = browser.new_page()
    with page.expect_event("pageerror"):
        page.evaluate(
            "setTimeout(function camera() { throw Error('unrelated fault'); }, 0)"
            "\n//# sourceURL=https://diagnostics.test:40041/camera.js"
        )
    with pytest.raises(AssertionError, match="unrelated fault"):
        consume_browser_errors(page, "40041")


@pytest.mark.parametrize("call", ["start", "read"])
def test_health_judgement_releases_a_frame_removed_inside_its_evaluation(
    browser, monkeypatch, call
):
    """The child ends its own lifetime while the driver's native call is in flight."""
    page = browser.new_page()
    page.route(
        "https://diagnostics.test/**",
        lambda route: route.fulfill(
            content_type="text/html", body='<iframe srcdoc="<p>Child</p>"></iframe>'
        ),
    )
    page.goto("https://diagnostics.test/")
    child = page.frames[1]
    child.evaluate(
        """call => {
          const remove = () => {
            parent.removedDuringJudgement = call;
            parent.document.querySelector('iframe').remove();
          };
          let judgement;
          Object.defineProperty(window, 'lfWatchJudgement', {
            configurable: true,
            get: () => judgement,
            set(value) {
              judgement = value;
              if (call === 'start') remove();
              else {
                // The driver's read checks for an error before completion.
                const error = value.error;
                Object.defineProperty(value, 'error', {
                  get: () => { remove(); return error; },
                  set() {},
                });
              }
            },
          });
        }""",
        call,
    )
    wait = child.wait_for_function
    failed_evaluations = []

    def observe_evaluation(*args, **kwargs):
        try:
            return wait(*args, **kwargs)
        except PlaywrightError as error:
            failed_evaluations.append((str(error), child.is_detached()))
            raise

    monkeypatch.setattr(child, "wait_for_function", observe_evaluation)
    judge_watches()
    assert page.evaluate("removedDuringJudgement") == call
    assert child.is_detached()
    assert failed_evaluations, "the in-flight native evaluation must fail"
    assert all(detached for _, detached in failed_evaluations), failed_evaluations


def test_health_judgement_still_fails_a_sensor_error(browser):
    page = browser.new_page()
    page.evaluate("""() => {
      window.savedJudgement = window.lfShiftsJudged;
      window.lfShiftsJudged = () => Promise.reject(Error('sensor failed'));
    }""")
    try:
        with pytest.raises(PlaywrightError, match="sensor failed"):
            judge_watches()
    finally:
        page.evaluate("window.lfShiftsJudged = window.savedJudgement")
