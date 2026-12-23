import json
import os

import pytest

from journeys import test_page_holds_still as still

pytestmark = pytest.mark.shifts_unsurveyed

WATCH = """() => {
  const log = window.__log = [];
  const page = document.scrollingElement;
  const top = (s) => document.querySelector(s)?.getBoundingClientRect().top;
  const at = () => [top('.lf-margin-preview:not([hidden])'), top('#p-22'), page.scrollTop,
    page.scrollHeight].map(v => v === undefined ? null : Math.round(v));
  const stack = () => new Error().stack.split('\\n').slice(3, 8)
    .map(l => l.trim().replace(/https?:\\/\\/[^/]*\\//, '').replace(/\\?[^:]*/, ''));
  const wrap = (proto, name) => {
    const own = proto[name];
    proto[name] = function (...args) {
      const before = at();
      const out = own.apply(this, args);
      log.push([name, this === page || this === window ? 'page' : this.className || this.id || this.tagName, before, at(), stack()]);
      return out;
    };
  };
  for (const name of ['scrollBy', 'scrollTo', 'scroll', 'scrollIntoView']) wrap(Element.prototype, name);
  for (const name of ['scrollBy', 'scrollTo', 'scroll']) wrap(window, name);
  const d = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
  Object.defineProperty(Element.prototype, 'scrollTop', {...d, set(v) {
    const before = at();
    d.set.call(this, v);
    log.push(['scrollTop=' + Math.round(v), this === page ? 'page' : this.className || this.id || this.tagName, before, at(), stack()]);
  }});
  const card = document.querySelector('.lf-margin-preview:not([hidden])');
  new MutationObserver(() => log.push(['card style', card.getAttribute('style'), at()]))
    .observe(card, {attributes: true, attributeFilter: ['style']});
  const next = () => requestAnimationFrame(() => {
    const before = at();
    const {port1, port2} = new MessageChannel();
    port1.onmessage = () => {
      const after = at();
      const last = log.at(-1);
      if (!(last && last[0] === 'frame' && JSON.stringify([last[1], last[2]]) === JSON.stringify([before, after])))
        log.push(['frame', before, after]);
      next();
    };
    port2.postMessage(null);
  });
  next();
}"""


@pytest.mark.parametrize("n", range(2))
def test_probe(browser, serve, n):
    built = still.floating_page(serve)
    page = still.open_page(browser, built.url)
    still.resized(page, 1440, 900)
    still.put_card("asked", words=True)(page, built)
    still.settle(page)
    still.rendered(page)
    page.evaluate(WATCH)
    added = "".join(still.ADDED.format(n=i) for i in range(4))
    html = built.source.replace('<p id="p-3">', added + '<p id="p-3">')
    still.stamp_page(built.page_dir, html, "Revision 2")
    still.wait_for_revision(page, 2)
    still.expect(page.locator("#added-3")).to_have_count(1)
    still.settle(page)
    still.rendered(page)
    log = page.evaluate("window.__log")
    with open(f"/tmp/lf-writes-{os.environ['LF_TREE']}-{n}.txt", "w") as out:
        for entry in log:
            out.write(json.dumps(entry) + "\n")
