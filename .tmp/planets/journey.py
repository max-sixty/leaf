"""The planets fault: comment on the Proxima Centauri b row, send, then the agent's
progress step and its answer arrive while the card stands near the window's foot."""

import json
import os
from pathlib import Path

from playwright.sync_api import Page

from leaf_dev.browser import settle
from leaf_dev.serving import PageClient, served_page

TEXT = (
    "what does the ~ mean here? if these sizes are guessed from mass, say so on the "
    "page and let me filter to only the measured ones"
)
OUT = Path(__file__).parent / os.environ.get("PLANETS_OUT", "out")

READ = """() => {
  const card = document.querySelector('.lf-margin-preview:not([hidden])');
  if (!card) return null;
  const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect();
    return [Math.round(b.top), Math.round(b.bottom), Math.round(b.height)]; };
  const scroller = card.querySelector('.lf-thread-transcript, [data-lf-scroller], .lf-transcript');
  const msgs = [...card.querySelectorAll('[data-lf-message]')].map(m => ({
    id: m.getAttribute('data-lf-message'), rect: r(m), text: m.innerText.slice(0, 80)}));
  const news = [...card.querySelectorAll('.lf-thread-news, .lf-news, button')]
    .filter(b => /New (reply|message)/.test(b.textContent)).map(b => ({cls: b.className, text: b.textContent, rect: r(b)}));
  return {card: r(card), innerHeight, scrollY, msgs, news};
}"""


def shot(page: Page, name: str) -> None:
    out = OUT / served_page.get().arm.name
    out.mkdir(parents=True, exist_ok=True)
    page.screenshot(path=str(out / f"{name}.png"))


def run(page: Page):
    served = served_page.get()
    readings = {}
    page.locator(
        "xpath=(//*[normalize-space(text())='Proxima Centauri b'])[1]/following::button[1]"
    ).first.click()
    page.wait_for_timeout(700)
    page.keyboard.type(TEXT)
    page.keyboard.press("Enter")
    page.wait_for_function(
        "() => document.querySelector('.lf-margin-preview:not([hidden]) [data-lf-thread]')"
    )
    settle(page)
    readings["sent"] = page.evaluate(READ)
    shot(page, "a-sent")
    root = page.locator(".lf-margin-preview [data-lf-thread]").first.get_attribute(
        "data-lf-thread"
    )
    served.leaf(
        "thread", "reply", str(served.directory), root, "--ephemeral", "--text",
        "I'll clarify the approximate size notation and make the measured-size entries easy to view separately.",
    )
    page.wait_for_timeout(1500)
    settle(page)
    readings["step"] = page.evaluate(READ)
    shot(page, "b-step")
    served.leaf(
        "thread", "reply", str(served.directory), root, "--text",
        "~ marks a size estimated from mass using the relation described on the page. I clarified that beside the Size filter; the page has no measured-only filter, so its Size filter still includes estimates.",
    )
    page.wait_for_timeout(1500)
    settle(page)
    readings["answer"] = page.evaluate(READ)
    shot(page, "c-answer")
    return readings
