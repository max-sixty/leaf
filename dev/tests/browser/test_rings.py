"""Developer-tool self-tests for `leaf_dev.rings` and `dev/leaf_dev/in_page/focus_rings.ts`."""

import io

import pytest
from journeys.test_render_controls import seen_stop
from PIL import Image
from playwright.sync_api import expect
from render_harness import any_suggestion_control, leaf_page, open_page, rgb_pixel

from leaf.source.render_probes import rendered
from leaf_dev.example_data import named_source
from leaf_dev.in_page import focus_rings
from leaf_dev.rings import current_location_ring, ring_rule, rings_drawn

pytestmark = pytest.mark.shifts_unsurveyed

RING_PROBE_PAGE = leaf_page(
    "ring",
    "<h1>Ring</h1><p>Words.</p>"
    '<div id="ring-holder"><button id="ring-control" type="button">Control</button></div>'
    "<p>After.</p>"
    '<script type="module">document.getElementById("ring-control").classList.add("lf-ui");</script>',
)


def test_the_ring_rule_reading_uses_browser_serialization(browser):
    """Formatting cannot hide a matched ring rule or credit an unmatched selector."""
    page = browser.new_page()
    page.set_content("""
      <style>
        @scope (.surface) {
          .absent, .carrier:has(
            > :is(button,input)
          )[data-note="x,  y"] { outline: var(--lf-focus-ring); }
        }
      </style>
      <div class="surface"><div class="carrier" data-note="x,  y">
        <button>Read</button>
      </div></div>
    """)
    assert ring_rule(page.locator(".carrier")) == (
        '@scope (.surface) { .carrier:has(> :is(button, input))[data-note="x,  y"]'
    )


def test_the_ring_reading_names_every_way_a_box_can_draw_nothing_past_its_edge(
    browser, serve
):
    """`shownBand` reports cuts from overflow, paint containment, and content-visibility."""
    example = named_source("release-notes")
    url = serve(example, comments=2, seed_log=False)
    page = open_page(browser, url)
    any_suggestion_control(page, "accept").first.focus()
    page.evaluate("document.activeElement.scrollIntoView({block: 'center'})")

    plant = """(how) => {
      const el = document.activeElement;
      let p = el.parentElement;
      while (getComputedStyle(p).display === 'contents') p = p.parentElement;
      p.style.overflow = p.style.contain = p.style.contentVisibility = '';
      el.style.outlineOffset = '8px';
      if (how === 'overflow') p.style.overflow = 'hidden';
      if (how === 'contain') p.style.contain = 'paint';
      if (how === 'content-visibility') p.style.contentVisibility = 'auto';
      const s = getComputedStyle(p);
      return `${s.overflowX}/${s.contain}/${s.contentVisibility}`;
    }"""

    clean = page.evaluate(plant, "none")
    assert current_location_ring(page)["cuts"] == [], clean
    for how in ("overflow", "contain", "content-visibility"):
        style = page.evaluate(plant, how)
        cuts = current_location_ring(page)["cuts"]
        assert any("left edge" in c for c in cuts), (how, style, cuts)


def test_seen_stop_reports_a_focused_target_stripped_of_its_ring(browser, serve):
    """`seen_stop` accepts a ringed stop and flags one whose outline is removed."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Target rings",
                '<h1>Target rings</h1><button id="target">Review</button>',
            )
        ),
    )
    target = page.locator("#target")
    page.keyboard.press("Tab")
    expect(target).to_be_focused()
    rendered(page)
    assert seen_stop(page) is None
    target.evaluate("node => node.style.setProperty('outline', 'none', 'important')")
    assert seen_stop(page), (
        "the focused target has no ring, but the stop reading accepts it"
    )


def test_the_ring_reading_sees_and_measures_a_ring_cast_as_a_shadow(browser, serve):
    """`shadowBand` distinguishes `--lf-focus-shadow` from lifts, inset washes, and wider bands."""
    page = open_page(browser, serve(RING_PROBE_PAGE))
    plant = """(how) => {
      const box = document.querySelector('main p');
      box.classList.toggle('probe-target', true);
      box.style.cssText = `position: fixed; left: 40px; top: ${innerHeight - 30}px;
        width: 120px; height: 30px; box-sizing: border-box; margin: 0`;
      if (how === 'a lift') box.style.boxShadow = '0 2px 8px var(--lf-shade)';
      if (how === 'an inset wash')
        box.style.boxShadow = 'inset var(--lf-focus-shadow)';
      if (how === 'a wider band')
        box.style.boxShadow = '0 0 0 calc(var(--lf-focus-ring-w) + 1px) var(--lf-ok)';
      if (how === 'the band itself')
        box.style.boxShadow = 'var(--lf-focus-shadow)';
      const cs = getComputedStyle(box);
      return [cs.boxShadow, cs.outlineStyle, box.getBoundingClientRect().bottom,
              innerHeight];
    }"""

    def reading():
        return next(
            (
                seen
                for seen in rings_drawn(page)
                if "probe-target" in seen["who"] and seen["here"]
            ),
            None,
        )

    for how in ("nothing", "a lift", "an inset wash", "a wider band"):
        shadow, outline, bottom, foot = page.evaluate(plant, how)
        assert outline == "none" and bottom == foot, (how, shadow)
        assert reading() is None, (how, shadow)

    shadow, _outline, _bottom, _foot = page.evaluate(plant, "the band itself")
    seen = reading()
    assert seen, shadow
    width = page.evaluate(
        "() => parseFloat(getComputedStyle(document.documentElement)"
        "  .getPropertyValue('--lf-focus-ring-w'))"
    )
    assert any(
        f"its bottom edge is {width:g}px outside the window" in cut
        for cut in seen["cuts"]
    ), seen["cuts"]


def test_the_ring_reading_still_sees_what_is_painted_over_a_ring(browser, serve):
    """Hit testing reports a fixed band laid over an outward ring's run."""
    page = open_page(browser, serve(RING_PROBE_PAGE))
    page.locator("body").click()
    page.locator("#ring-control").focus()
    page.keyboard.press("Tab")
    page.keyboard.press("Shift+Tab")
    assert current_location_ring(page)
    assert current_location_ring(page)["covers"] == []
    page.evaluate(
        """() => {
          const b = document.activeElement.getBoundingClientRect();
          const d = document.createElement('div');
          d.style.cssText = `position: fixed; z-index: 99999; background: red;
            left: ${b.left - 8}px; top: ${b.top - 5}px;
            width: ${b.width + 16}px; height: 4px;`;
          document.body.append(d);
        }"""
    )
    assert any("top edge is under" in c for c in current_location_ring(page)["covers"])


def test_the_ring_reading_passes_over_a_neighbour_the_control_paints_across(
    browser, serve
):
    """Stacking-context ranking excuses boxes a z-index control paints over and flags lifted covers."""
    page = open_page(browser, serve(RING_PROBE_PAGE))
    page.evaluate(
        """() => {
          document.getElementById('ring-holder').style.position = 'relative';
          const control = document.getElementById('ring-control');
          control.style.cssText = `position: relative; z-index: 1;
            outline: var(--lf-focus-ring); outline-offset: 2px;`;
          control.focus();
        }"""
    )
    current_location = current_location_ring(page)
    assert current_location and current_location["covers"] == [], current_location

    plant = """({z, wrap, isolate = false}) => {
      document.querySelector('.lf-under-plant')?.remove();
      const grip = document.getElementById('ring-control');
      const cs = getComputedStyle(grip);
      const grow = parseFloat(cs.outlineWidth) + parseFloat(cs.outlineOffset);
      const b = grip.getBoundingClientRect();
      const mid = (Math.max(b.top - grow, 0) + Math.min(b.bottom + grow, innerHeight)) / 2;
      const holder = document.getElementById('ring-holder')
        .appendChild(document.createElement('div'));
      holder.className = 'lf-under-plant';
      Object.assign(holder.style, {position: 'absolute', inset: '0'});
      const under = wrap ? holder.appendChild(document.createElement('div')) : holder;
      if (wrap) Object.assign(under.style, {height: '100%'});
      if (isolate) under.style.opacity = '0.99';
      const band = under.appendChild(document.createElement('div'));
      Object.assign(band.style, {
        position: 'fixed', background: 'red',
        left: `${b.right}px`, top: `${mid - 20}px`,
        width: `${grow + 1}px`, height: '40px',
      });
      if (z) band.style.zIndex = String(z);
      return grow;
    }"""

    assert page.evaluate(plant, {"z": 0, "wrap": False}) > 0
    assert current_location_ring(page)["covers"] == []

    page.evaluate(plant, {"z": 2, "wrap": False})
    assert any(
        "right edge is under" in c for c in current_location_ring(page)["covers"]
    )

    page.evaluate(plant, {"z": 0, "wrap": True})
    assert current_location_ring(page)["covers"] == []

    for z in (1, 2):
        page.evaluate(plant, {"z": z, "wrap": True, "isolate": True})
        x, y = page.evaluate("""() => {
          const grip = document.getElementById('ring-control');
          const cs = getComputedStyle(grip);
          const b = grip.getBoundingClientRect();
          return [b.right + parseFloat(cs.outlineOffset) + parseFloat(cs.outlineWidth) / 2,
                  (b.top + b.bottom) / 2];
        }""")
        shot = page.screenshot(
            clip={"x": x - 0.5, "y": y - 0.5, "width": 1, "height": 1}
        )
        red, green, blue = rgb_pixel(
            Image.open(io.BytesIO(shot)).convert("RGB"), (0, 0)
        )
        painted = red > 200 and green < 80 and blue < 80
        covers = current_location_ring(page)["covers"]
        assert bool(covers) == painted, (z, covers, painted)

    page.evaluate("() => document.querySelector('.lf-under-plant').remove()")


def test_the_ring_reading_sees_a_neighbour_lifted_out_of_the_flow_it_was_ranked_in(
    browser, serve
):
    """A positioned neighbour in a static holder paints over a z-index: auto control."""
    page = open_page(browser, serve(RING_PROBE_PAGE))
    page.evaluate(
        """() => {
          const control = document.getElementById('ring-control');
          control.style.cssText = `position: relative; z-index: auto;
            outline: var(--lf-focus-ring); outline-offset: 2px;`;
          control.focus();
        }"""
    )
    current_location = current_location_ring(page)
    assert current_location and current_location["covers"] == [], current_location

    page.evaluate(
        """() => {
          const b = document.activeElement.getBoundingClientRect();
          const holder = document.createElement('div');
          holder.style.cssText = 'margin-top: -100vh; height: 100vh;';
          const band = document.createElement('div');
          band.style.cssText = `position: fixed; background: red;
            left: ${b.left - 8}px; top: ${b.top - 5}px;
            width: ${b.width + 16}px; height: 4px;`;
          holder.append(band);
          document.getElementById('ring-holder').append(holder);
        }"""
    )
    assert any("top edge is under" in c for c in current_location_ring(page)["covers"])

    page.evaluate(
        """() => {
          const band = document.querySelector('#ring-holder > div:last-child > div');
          const context = document.createElement('div');
          context.style.opacity = '0.99';
          band.style.zIndex = '1';
          band.replaceWith(context);
          context.append(band);
        }"""
    )
    assert any("top edge is under" in c for c in current_location_ring(page)["covers"])

    page.evaluate(
        """() => {
          const context = document.querySelector('#ring-holder > div:last-child > div');
          Object.assign(context.style, {height: '100vh', marginBottom: '-100vh'});
          const holder = document.getElementById('ring-holder');
          holder.prepend(context);
          document.querySelector('#ring-holder > div:last-child').remove();
        }"""
    )
    x, y = page.evaluate("""() => {
      const b = document.activeElement.getBoundingClientRect();
      return [b.left + b.width / 2, b.top - 3];
    }""")
    shot = page.screenshot(clip={"x": x - 0.5, "y": y - 0.5, "width": 1, "height": 1})
    red, green, blue = rgb_pixel(Image.open(io.BytesIO(shot)).convert("RGB"), (0, 0))
    assert not (red > 200 and green < 80 and blue < 80)
    assert current_location_ring(page)["covers"] == []


def test_the_ring_reading_sees_a_neighbour_paint_over_a_ring_drawn_inside_its_box(
    browser, serve
):
    """Inset ring cover checks step inside the inset band before excusing a cover."""
    page = open_page(browser, serve(RING_PROBE_PAGE))
    inset = page.evaluate(
        """() => {
      const control = document.getElementById('ring-control');
      control.style.cssText = `--lf-focus-ring-w: 4px;
        outline: var(--lf-focus-ring-w) solid var(--lf-ok);
        outline-offset: calc(-1 * var(--lf-focus-ring-w)); padding: 12px 24px;`;
      control.focus();
      const s = getComputedStyle(control);
      return [parseFloat(s.outlineWidth), parseFloat(s.outlineOffset)];
    }"""
    )
    assert inset[0] > 0 and inset[1] <= -inset[0], inset

    plant = """(depth) => {
      document.querySelector('.lf-ring-plant')?.remove();
      if (!depth) return null;
      const r = document.activeElement.getBoundingClientRect();
      const over = document.documentElement.appendChild(
        document.createElement('div'));
      over.className = 'lf-ring-plant';
      Object.assign(over.style, {
        position: 'fixed', zIndex: '9999',
        background: 'var(--lf-card)',
        left: `${r.left}px`, top: `${r.top}px`,
        width: `${r.width}px`, height: `${depth}px`,
      });
      return over.getBoundingClientRect().height;
    }"""

    page.evaluate(plant, 0)
    assert current_location_ring(page)["covers"] == []

    page.evaluate(plant, inset[0])
    assert any("top edge" in c for c in current_location_ring(page)["covers"])


def test_the_focus_sweep_distinguishes_stops_inside_a_live_frame(browser, serve):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Frame stops",
                '<h1>Frame stops</h1><iframe srcdoc="<button id=first>First</button>'
                '<button id=second>Second</button>"></iframe>',
            )
        ),
    )
    page.frame_locator("iframe").locator("#first").focus()
    assert focus_rings.new_stop(page) == "new"
    page.frame_locator("iframe").locator("#second").focus()
    assert focus_rings.new_stop(page) == "new"


def test_the_ring_reading_measures_a_displaced_pseudo_element(browser, serve):
    """A pseudo's ring is checked where it paints, even outside its originating box."""
    page = open_page(browser, serve(RING_PROBE_PAGE))
    page.evaluate("""() => {
      const sheet = document.createElement('style');
      document.head.append(sheet);
      sheet.textContent = `
        #ring-holder { position: relative; height: 200px; }
        #ring-control { outline: none; }
        #ring-control::after {
          content: ''; position: absolute; pointer-events: none;
          left: 80px; top: 80px; width: 120px; height: 30px;
          outline: var(--lf-focus-ring); outline-offset: -2px;
        }`;
      document.getElementById('ring-control').focus();
    }""")
    current_location = current_location_ring(page)
    assert current_location and current_location["pseudo"] == "after", current_location
    assert current_location["cuts"] == current_location["covers"] == [], (
        current_location
    )

    page.evaluate("""() => {
      const holder = document.getElementById('ring-holder').getBoundingClientRect();
      const band = document.body.appendChild(document.createElement('div'));
      band.style.cssText = `position: fixed; z-index: 99999; background: red;
        left: ${holder.left + 80}px; top: ${holder.top + 80}px;
        width: 120px; height: 2px;`;
    }""")
    assert any("top edge is under" in c for c in current_location_ring(page)["covers"])


def test_the_ring_reading_passes_over_a_reach_inside_the_control_that_paints_nothing(
    browser, serve
):
    """Screenshot verification excuses a transparent pseudo reach and reports a painted one."""
    page = open_page(browser, serve(RING_PROBE_PAGE))
    page.evaluate("""() => {
      const sheet = document.createElement('style');
      document.head.append(sheet);
      sheet.textContent = `
        #ring-control {
          position: relative; padding: 12px 24px;
          outline: var(--lf-focus-ring);
          outline-offset: calc(-1 * var(--lf-focus-ring-w));
        }
        #ring-reach { position: absolute; left: 12px; top: 0; bottom: 0; width: 4px; }
        #ring-reach::after {
          content: ''; position: absolute; inset-block: 0; inset-inline: -12px 100%;
        }
        #ring-reach.lf-painted::after { background: red; }`;
      const control = document.getElementById('ring-control');
      control.append(Object.assign(document.createElement('span'), { id: 'ring-reach' }));
      control.focus();
    }""")
    clear = current_location_ring(page)
    assert clear and clear["covers"] == [], clear

    page.locator("#ring-reach").evaluate("reach => reach.classList.add('lf-painted')")
    assert any("left edge" in c for c in current_location_ring(page)["covers"])
