"""How each margin entry is drawn, labelled and kept through repaints. The bounds on a
repaint's work are held on the corpus (`journeys/test_render_check.py`), and every face
an entry wears is reviewed with `uv run leaf-dev margin-entries`."""

import re

import pytest
from interact_support import append_carried_log_record, append_command
from playwright.sync_api import Page, expect
from render_cases_interaction import PANEL_PAGE, SUGGESTION_PAGE, live_url
from render_cases_layout import token_colour
from render_cases_widgets import chart_markup
from render_harness import (
    PREVIEW,
    cursor_over,
    draft_control,
    leaf_page,
    margins_laid_out,
    open_page,
    press_draft_control,
    resized,
    sending,
    stamp_page,
    told,
    wait_for_revision,
)

from browser.margin import (
    _comment_on,
)
from browser.threads import append_agent_reply, open_panel_thread
from leaf.log import event_log as events_model
from leaf.source.render_probes import rendered
from leaf_dev.browser import PANEL_THREAD, contribute

pytestmark = pytest.mark.shifts_unsurveyed


def _refreshes_restate_no_margin_name(page, population):
    """A viewport refresh must not rewrite a name, state, word, or place it is not changing.

    `render` follows semantic and viewport refreshes, so an unconditional write here
    restates itself on a page nobody has touched: the mutation stream a
    screen reader rebuilds its buffer from, and a dirty box for whatever reads
    next.

    What the pass wrote without changing anything is one reading rather than two.
    An attribute the pass leaves carrying the value it opened with said nothing,
    whether one writer restated it or two took turns over it — and the turns are
    the reading a same-value predicate cannot take, because each leg differs from
    the value before it. Both are records a reader rebuilds from.

    Every row lives in the margin layer, whatever it holds, and a widget in a thread
    message draws its contributions' group beside it (`features/inline-contributions.js`). So
    the watch is rooted at the layer, the Map door, the inline hosts, and the page's
    boxes. The reach is asserted the way the
    population is: a run where rows stood somewhere the watch does not reach would
    otherwise return the same clean `[]` it returns when nothing is wrong.

    Half of `render` runs in a frame callback — `scheduleMarginLayout` and
    `scheduleRoving` are its whole tail — and five refreshes in one synchronous task
    never reach it. Each refresh is therefore
    read across a settled frame, which both pages allow. The layout pass
    places every row from what it writes, so a refresh that restated a posture, an
    offset or a push shows up here as a restatement.
    """
    for selector, least in population.items():
        assert page.locator(selector).count() >= least, selector
    refresh = page.evaluate(
        """async ({refreshes}) => {
          const frame = () => new Promise(
            resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
          const text = nodes => [...nodes].map(node => node.textContent).join('');
          const layer = document.querySelector('nav.lf-margin-projection');
          const hosts = [...document.querySelectorAll('.lf-margin-cluster')];
          const pageBoxes = [...document.querySelectorAll('main, main *')];
          const roots = [layer, ...document.querySelectorAll(
              'div.lf-ui[data-lf-margin-for]:not(.lf-margin-cluster)')];
          // Collected from the callback rather than by `takeRecords` alone: letting a
          // frame settle passes a microtask checkpoint, which delivers the records to
          // the callback and empties the queue a bare `takeRecords` would read.
          const seen = [];
          const observer = new MutationObserver(list => seen.push(...list));
          for (const root of roots)
            observer.observe(root, {subtree: true, childList: true,
              characterData: true, characterDataOldValue: true,
              attributes: true, attributeOldValue: true});
          // A placement pass must not restate authored style on any content box.
          for (const box of pageBoxes)
            observer.observe(box, {attributes: true, attributeOldValue: true,
              attributeFilter: ['style']});
          const on = record => record.target.className || record.target.nodeName;
          const unchanged = [];
          for (let i = 0; i < refreshes; i++) {
            window.dispatchEvent(new Event('resize'));
            await frame();
            await frame();
            seen.push(...observer.takeRecords());
            const records = seen.splice(0);
            // The value each attribute carried before this pass touched it.
            const opened = new Map();
            for (const record of records) {
              if (record.type !== 'attributes') continue;
              let byName = opened.get(record.target);
              if (!byName) opened.set(record.target, byName = new Map());
              if (!byName.has(record.attributeName))
                byName.set(record.attributeName, record.oldValue);
            }
            for (const record of records) {
              if (record.type === 'attributes') {
                const now = record.target.getAttribute(record.attributeName);
                const opening = opened.get(record.target).get(record.attributeName);
                if (opening === now)
                  unchanged.push({on: on(record), wrote: record.attributeName,
                                  said: opening});
              } else if (record.type === 'characterData') {
                if (record.oldValue === record.target.data)
                  unchanged.push({on: on(record), wrote: 'text',
                                  said: record.oldValue});
              } else if (text(record.removedNodes) === text(record.addedNodes)
                         && record.removedNodes.length > 0)
                unchanged.push({on: on(record), wrote: 'children',
                                said: text(record.addedNodes)});
            }
          }
          observer.disconnect();
          return {
            unchanged,
            outside: hosts.filter(host => !layer.contains(host)).length,
            pageBoxes: pageBoxes.length,
          };
        }""",
        {"refreshes": 5},
    )
    assert refresh["unchanged"] == [], refresh["unchanged"]
    # The reach the readings above are worth: every row stands in the watched layer,
    # and every authored box is watched too.
    assert refresh["outside"] == 0, refresh
    assert refresh["pageBoxes"] > 0, refresh


def test_a_contributed_control_says_its_name_and_what_its_context_and_title_add(
    browser, serve
):
    """The control Leaf draws for a contribution says its name, with what its context
    and title add, to a resting pointer, and its name to a screen reader. Every surface
    draws a contribution's control the same way (`contributedControl`)."""
    page = open_page(
        browser, serve(leaf_page("Entry names", '<p id="target">Read it.</p>'))
    )
    contribute(
        page,
        {
            "target": {
                "icon": "dot",
                "label": "Read inline name",
                "context": "Patch ready",
                "title": "Reads at once",
                "behavior": "disclosure",
            }
        },
    )
    control = page.get_by_role("button", name="Read inline name", exact=True)
    expect(control).to_have_attribute(
        "title", "Read inline name · Patch ready · Reads at once"
    )


def test_a_refresh_restates_nothing_on_a_status_entry(browser, serve):
    """A status entry, which nothing presses, stands on a span seat rather than a
    button, and a refresh restates none of what that seat's writer wrote."""
    page = open_page(
        browser, serve(leaf_page("A status", '<p id="target">Recorded.</p>'))
    )
    resized(page, 1440, 900)
    contribute(
        page, {"target": {"icon": "sent", "label": "Sent", "behavior": "status"}}
    )
    status = page.locator('.lf-margin-entry[data-lf-behavior="status"]')
    expect(status).to_have_attribute("role", "status")
    margins_laid_out(page)
    _refreshes_restate_no_margin_name(
        page, {'.lf-margin-entry[data-lf-behavior="status"]': 1}
    )


FACES_PAGE = leaf_page(
    "Face treatments",
    '<lf-group id="ask" label="Keep the store?"><h2>Keep the store?</h2>'
    '<lf-options id="ask-choice"><lf-option id="keep">Keep</lf-option>'
    '<lf-option id="drop">Drop</lf-option></lf-options></lf-group>'
    '<p id="open">An open disclosure.</p>'
    '<p id="shut">A shut disclosure.</p>'
    '<p id="glyph">A glyph.</p>'
    '<p id="held">An action that waits.</p>'
    '<p id="delivered">An entry the agent took in.</p>',
)


def test_a_face_wears_what_its_entry_and_the_user_s_place_say(browser, serve):
    """An open disclosure wears the accent border, a disclosure under the pointer the
    chip ground and accent border with the pointer hand, and one the keyboard is on a
    solid ring; an entry that takes no press wears the plain arrow, one the agent took
    in its icon in the accent with no shadow, and a glyph stands in place of an icon.
    The marker of the question the user arrived at wears the user's green, at the width
    it had, with no shadow."""
    page = open_page(browser, serve(FACES_PAGE))
    resized(page, 1440, 900)
    contribute(
        page,
        {
            "open": {
                "icon": "inbox",
                "label": "Open",
                "behavior": "disclosure",
                "relation": {"kind": "element", "id": "open", "expanded": True},
            },
            "shut": {"icon": "comment", "label": "Shut", "behavior": "disclosure"},
            "glyph": {"glyph": "🤔", "label": "Thinking", "behavior": "disclosure"},
            "held": {"icon": "check", "label": "Held", "disabled": True},
            "delivered": {
                "icon": "comment",
                "label": "Delivered",
                "behavior": "disclosure",
                "workflowReceipt": {
                    "id": "delivered",
                    "subject": {"kind": "widget", "id": "delivered"},
                    "state": "waiting",
                    "reason": None,
                    "taken_in": True,
                },
            },
        },
    )
    accent = token_colour(page, "--lf-accent")
    opened = page.get_by_role("button", name="Open", exact=True)
    expect(opened).to_have_attribute("aria-expanded", "true")
    expect(opened).to_have_css("border-top-color", accent)
    glyph = page.get_by_role("button", name="Thinking", exact=True)
    expect(glyph.locator(".lf-margin-entry-glyph")).to_have_text("🤔")
    expect(page.get_by_role("button", name="Held", exact=True)).to_have_css(
        "cursor", "default"
    )
    shut = page.get_by_role("button", name="Shut", exact=True)
    shut.hover()
    expect(shut).to_have_css("cursor", "pointer")
    expect(shut).to_have_css("background-color", token_colour(page, "--lf-chip"))
    expect(shut).to_have_css("border-top-color", accent)
    page.mouse.move(0, 0)
    shut.focus()
    page.keyboard.press("Tab")
    page.keyboard.press("Shift+Tab")
    expect(shut).to_be_focused()
    expect(shut).to_have_css("outline-style", "solid")
    delivered = page.get_by_role("button", name="Delivered", exact=True)
    expect(delivered).to_have_attribute("data-lf-agent-workflow", "delivered")
    expect(delivered.locator(".lf-margin-entry-icon")).to_have_css("color", accent)
    expect(delivered).to_have_css("box-shadow", "none")

    marker = page.locator('[data-lf-margin-for="ask"] .lf-margin-marker')
    width = marker.evaluate("node => getComputedStyle(node).borderTopWidth")
    page.keyboard.press("m")
    expect(marker).to_have_attribute("data-lf-target-selected", "")
    expect(marker).to_have_css("border-top-color", token_colour(page, "--lf-ok"))
    expect(marker).to_have_css("border-top-width", width)
    expect(marker).to_have_css("box-shadow", "none")


QUESTION_MARKERS_PAGE = leaf_page(
    "Question markers",
    """
<h1 id="h">Two open questions</h1>
<lf-group id="short-ask" label="Where should sessions live?"><h2 id="short-ask-h">Where should sessions live?</h2>
<lf-options id="short-choice">
  <lf-option id="short-a" label="Keep the store"><strong>Keep the store</strong></lf-option>
  <lf-option id="short-b" label="Signed tokens"><strong>Signed tokens</strong></lf-option>
</lf-options></lf-group>
<p id="between">Between the two questions, a paragraph of ordinary prose.</p>
<lf-group id="long-ask" label="Should the nightly export keep writing one file per tenant, or roll every tenant into a single partitioned archive?"><h2 id="long-ask-h">Should the nightly export keep writing one file per tenant,
or roll every tenant into a single partitioned archive?</h2>
<lf-options id="long-choice">
  <lf-option id="long-a" label="One file per tenant"><strong>One file per tenant</strong></lf-option>
  <lf-option id="long-b" label="One archive"><strong>One archive</strong></lf-option>
</lf-options></lf-group>
""",
)


def test_a_question_marker_names_its_question_once_the_user_points_at_it(
    browser, serve
):
    """Arriving at a question with `m` paints its On Me marker selected, and only its
    marker, and opens nothing over the ask's controls.

    Resting the pointer on a question's marker shows what the question asks, not only
    "Ask…", which the marker's glyph already says. Its accessible name identifies
    the question too, independently of how the visible label fits."""
    page = open_page(browser, serve(QUESTION_MARKERS_PAGE))
    resized(page, 1440, 900)

    def on_me_marker(item):
        return page.locator(
            f'[data-lf-margin-for="{item}"] .lf-margin-marker[data-lf-kinds~="on-me"]'
        )

    page.keyboard.press("m")
    expect(on_me_marker("short-ask")).to_have_attribute("data-lf-target-selected", "")
    expect(on_me_marker("long-ask")).not_to_have_attribute(
        "data-lf-target-selected", re.compile(".*")
    )
    rendered(page)
    expect(page.locator(PREVIEW)).to_have_count(0)

    question = page.locator("#long-ask h2").evaluate(
        "h => h.textContent.replace(/\\s+/g, ' ').trim()"
    )
    for item, words in (
        ("short-ask", "Where should sessions live?"),
        ("long-ask", question),
    ):
        marker = on_me_marker(item)
        expect(marker.locator(".lf-margin-entry-icon")).to_have_attribute(
            "data-lf-icon", "inbox"
        )
        assert words in marker.get_attribute("title")
    # The accessible route includes the question's distinguishing alternative.
    expect(on_me_marker("long-ask")).to_have_accessible_name(
        re.compile("roll every tenant")
    )


def test_an_unchanged_repaint_cannot_cancel_a_margin_entry_press(browser, serve):
    """The retained margin entry keeps its hit-tested descendants through reconciliation."""
    comment = {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "text": "Hold this thread margin entry across a state repaint.",
        "anchor": {"element": "how-cap"},
    }
    another = {
        **comment,
        "text": "Keep the count badge under the same pointer too.",
    }
    page = open_page(browser, serve(PANEL_PAGE, events=[comment, another]))
    resized(page, 1280, 900)
    marker = page.locator('[data-lf-margin-for="how-cap"] > .lf-margin-marker')
    icon = marker.locator(":scope > .lf-margin-entry-icon")
    badge = marker.locator(":scope > .lf-badges > .lf-badge-count")
    icon.evaluate("node => { window.__heldMarginEntryIcon = node; }")
    badge.evaluate("node => { window.__heldMarginEntryBadge = node; }")
    marker.evaluate(
        """button => button.addEventListener('click', () => {
          button.dataset.testClicks = String(Number(button.dataset.testClicks || 0) + 1);
        })"""
    )
    box = badge.bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.down()
    page.evaluate(
        """async () => {
          window.dispatchEvent(new Event('resize'));
          await new Promise(requestAnimationFrame);
          await new Promise(requestAnimationFrame);
        }"""
    )
    assert icon.evaluate("node => node === window.__heldMarginEntryIcon")
    assert badge.evaluate("node => node === window.__heldMarginEntryBadge")
    page.mouse.up()
    expect(marker).to_have_attribute("data-test-clicks", "1")


def test_a_margin_control_reordered_into_another_list_keeps_the_user_on_it(
    browser, serve
):
    """A control that moves between a row's direct entries and its options keeps the user
    on it, and its press, while the row and its options stand open."""
    fixture = leaf_page("Retained margin controls", '<p id="target">Review this.</p>')
    page = open_page(browser, serve(fixture))
    resized(page, 1440, 900)
    page.evaluate(
        """async () => {
          const {registerContribution} =
            await window.__lfCheckApi();
          let swapped = false;
          let changed = false;
          const registration = registerContribution({
            key: 'retained', target: document.querySelector('#target'),
            read: () => ({entries: [
              {key: 'a', glyph: 'A', label: changed ? 'Action A now' : 'Action A',
                rank: swapped ? 'secondary' : 'primary'},
              {key: 'b', glyph: 'B', label: 'Action B',
                rank: swapped ? 'primary' : 'secondary'},
              {key: 'c', glyph: 'C', label: 'Action C', rank: 'secondary'},
            ]}),
            activate: key => {
              window.lfRetainedMarginClicks.push(key);
            },
          });
          window.lfRetainedMarginClicks = [];
          window.lfRetainedMargin = {
            registration,
            swap() {
              swapped = true;
              registration.update();
            },
            change() {
              changed = true;
              registration.update();
            },
          };
        }"""
    )
    host = page.locator('[data-lf-margin-for="target"]')
    more = host.locator(":scope > .lf-margin-more")
    more.click()
    option_b = host.get_by_role("button", name="Action B", exact=True)
    option_b.focus()
    host.evaluate("node => window.lfRetainedMarginHost = node")

    reading = page.evaluate(
        """async () => {
          window.lfRetainedMargin.swap();
          await new Promise((resolve) => setTimeout(resolve));
          const host = document.querySelector('[data-lf-margin-for="target"]');
          const b = window.lfRetainedMargin.registration.control('b', 'margin', true);
          return {
            sameHost: host === window.lfRetainedMarginHost,
            focused: document.activeElement === b,
            open: host.hasAttribute('data-lf-options-open'),
            direct: host.querySelector('[data-lf-margin-entry-primary]')
              ?.dataset.lfMarginEntryKey,
            options: [...host.querySelectorAll(
              ':scope > .lf-margin-options .lf-margin-entry')]
              .map(node => node.dataset.lfMarginEntryKey),
          };
        }"""
    )
    assert reading == {
        "sameHost": True,
        "focused": True,
        "open": True,
        "direct": "b",
        "options": ["a", "c"],
    }

    action_a = host.locator('[data-lf-margin-entry-key="a"]')
    expect(action_a).to_have_accessible_name("Action A")
    action_a.evaluate("node => window.lfRetainedMarginA = node")
    box = action_a.bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.down()
    # Native pointer focus leaves B before arriving at A. That transfer stays
    # inside the cluster, so it must not fold the options under the held press.
    expect(action_a).to_be_focused()
    expect(host).to_have_attribute("data-lf-options-open", "")
    page.evaluate("() => window.lfRetainedMargin.change()")
    expect(action_a).to_have_accessible_name("Action A now")
    assert action_a.evaluate("node => node === window.lfRetainedMarginA")
    page.mouse.up()
    assert page.evaluate("() => window.lfRetainedMarginClicks") == ["a"]

    action_a.focus()
    resized(page, 820, 900)
    resized(page, 1440, 900)
    assert host.evaluate("node => node === window.lfRetainedMarginHost")
    assert action_a.evaluate("node => node === window.lfRetainedMarginA")
    expect(action_a).to_be_focused()
    expect(host).to_have_attribute("data-lf-options-open", "")


# A suggestion an agent's reply carries, whose widget's seat in the thread's drawing
# draws the controls a contribution with it as its source puts beside it.
MESSAGE_SUGGESTION = (
    'Read <lf-suggestion id="sug-m"><lf-old>hourly</lf-old>'
    "<lf-new>daily</lf-new></lf-suggestion> instead."
)


def open_message_widget(page: Page, serve) -> None:
    """Open the panel's view of a thread whose agent reply carries `sug-m`, wide enough
    that the open panel covers none of the margin."""
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "How often?",
            "anchor": {"section": "h"},
        },
    )
    append_agent_reply(serve.page_dir, root["id"], MESSAGE_SUGGESTION)
    resized(page, 2400, 900)
    told(page)
    open_panel_thread(page, root["id"])
    expect(page.locator(f"{PANEL_THREAD} lf-suggestion#sug-m")).to_have_count(1)


def test_a_contributed_control_in_a_message_keeps_its_node_through_its_changes(
    browser, serve
):
    """The group beside a widget in a thread message keeps each control's node while its
    entries reorder, keeps the user on it, and completes a press held across a change
    of its name; a target moving elsewhere in the thread leaves it standing."""
    page = open_page(browser, serve(SUGGESTION_PAGE))
    open_message_widget(page, serve)
    page.evaluate(
        """async () => {
          const {registerContribution} = await window.__lfCheckApi();
          const widget = document.querySelector('.lf-fp-view lf-suggestion#sug-m');
          let target = widget;
          let swapped = false;
          let changed = false;
          const registration = registerContribution({
            key: 'inline-kept', target: () => target, source: widget,
            read: () => ({entries: (swapped ? ['b', 'a'] : ['a', 'b']).map(key =>
              ({key, glyph: key.toUpperCase(),
                label: key === 'a' && changed ? 'Inline A now' : `Inline ${key.toUpperCase()}`}))}),
            activate: key => window.lfInlineClicks.push(key),
          });
          window.lfInlineClicks = [];
          window.lfInline = {
            registration,
            swap() {
              swapped = true;
              registration.update();
            },
            change() {
              changed = true;
              registration.update();
            },
            retarget() {
              target = widget.parentElement;
              registration.update();
            },
          };
        }"""
    )
    group = page.locator('.lf-fp-view [data-lf-margin-for="sug-m"]')
    action_a = group.locator('[data-lf-margin-entry-key="a"]')
    expect(action_a).to_have_accessible_name("Inline A")
    expect(group).to_have_attribute("role", "group")
    action_a.focus()
    group.evaluate("node => window.lfInlineGroup = node")
    action_a.evaluate("node => window.lfInlineA = node")

    reading = page.evaluate(
        """async () => {
          window.lfInline.swap();
          await new Promise((resolve) => setTimeout(resolve));
          const group = document.querySelector('.lf-fp-view [data-lf-margin-for="sug-m"]');
          const a = window.lfInline.registration.control('a', 'inline', true);
          return {
            sameGroup: group === window.lfInlineGroup,
            sameControl: a === window.lfInlineA,
            focused: document.activeElement === a,
            order: [...group.querySelectorAll(':scope > .lf-margin-entry')]
              .map(node => node.dataset.lfMarginEntryKey)
              .filter(key => key === 'a' || key === 'b'),
          };
        }"""
    )
    assert reading == {
        "sameGroup": True,
        "sameControl": True,
        "focused": True,
        "order": ["b", "a"],
    }

    box = action_a.bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.down()
    page.evaluate("() => window.lfInline.change()")
    expect(action_a).to_have_accessible_name("Inline A now")
    assert action_a.evaluate("node => node === window.lfInlineA")
    page.mouse.up()
    assert page.evaluate("() => window.lfInlineClicks") == ["a"]

    page.evaluate("() => window.lfInline.retarget()")
    expect(action_a).to_have_count(1)
    assert action_a.evaluate("node => node === window.lfInlineA")
    expect(action_a).to_be_focused()


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_press_on_a_message_widget_s_control_lands_only_where_it_asks(
    request, serve, engine
):
    """Accept on a suggestion in a thread message puts the user on its Undo, and Undo
    puts them back on Accept, through nothing else: the panel that holds the message
    leaves a user the suggestion places to it, so a listener to focus hears only the
    control the suggestion asks for."""
    page = open_page(request.getfixturevalue(engine), serve(SUGGESTION_PAGE))
    open_message_widget(page, serve)
    group = page.locator('.lf-fp-view [data-lf-margin-for="sug-m"]')
    group.locator('[data-lf-margin-entry-key="accept"]').focus()
    page.evaluate(
        """() => {
          window.lfArrivals = [];
          document.addEventListener('focusin', (event) => window.lfArrivals.push(
            event.target.dataset?.lfMarginEntryKey ?? event.target.localName), true);
        }"""
    )
    page.keyboard.press("Enter")
    expect(group.locator('[data-lf-margin-entry-key="undo"]')).to_be_focused()
    page.keyboard.press("Enter")
    expect(group.locator('[data-lf-margin-entry-key="accept"]')).to_be_focused()
    rendered(page)
    assert page.evaluate("() => window.lfArrivals") == ["undo", "accept"]


# A page whose `mover` contribution, with a widget in a thread message as its source,
# has its target move (`lfMover`, `lfCarry`) between the page and that thread, beside a
# `stayer` contribution on the page target.
MOVER_SETUP = """async () => {
      const {registerContribution} = await window.__lfCheckApi();
      const thread = document.querySelector('.lf-fp-view lf-suggestion#sug-m');
      const carried = document.createElement('p');
      carried.id = 'carried';
      carried.textContent = 'A carried target';
      const home = document.getElementById('h');
      home.after(carried);
      const targets = {
        page: home,
        thread,
        elsewhere: document.getElementById('insert'),
        carried,
      };
      let target = targets.page;
      const registration = registerContribution({
        key: 'mover', target: () => target, source: thread,
        read: () => ({entries: [{key: 'go', glyph: 'G', label: 'Go there'},
          ...(window.lfMoverAlso ? [{key: 'next', glyph: 'N', label: 'Next there'}] : [])]}),
        activate: key => window.lfMoverPresses.push(key),
      });
      // Another contribution's action stays beside the page target, which the row
      // the mover leaves would otherwise put its user on.
      window.lfStayKeys = ['stay'];
      window.lfStayer = registerContribution({
        key: 'stayer', target: targets.page,
        read: () => ({entries: window.lfStayKeys.map(key =>
          ({key, glyph: key[0].toUpperCase(), label: `Act ${key}`}))}),
        activate: () => {},
      });
      window.lfMoverPresses = [];
      window.lfMover = (to, focus = null) => {
        target = targets[to];
        registration.update({focus});
      };
      window.lfCarry = (into) => {
        if (into) thread.parentElement.after(carried);
        else home.after(carried);
        registration.update();
      };
    }"""


def open_movers(page: Page, serve) -> None:
    open_message_widget(page, serve)
    page.evaluate(MOVER_SETUP)


# The mover's control in the thread, beside the widget it has as its source.
IN_THREAD = '.lf-fp-view [data-lf-margin-for="sug-m"] [data-lf-margin-entry-key="go"]'


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_user_on_a_contributed_control_follows_its_target_between_page_and_thread(
    request, serve, engine
):
    """Each place draws its own control for an entry: the margin's rail beside a target
    on the page, the seat beside the widget a thread message's drawing holds for one
    inside the thread. A user on the entry's control follows the entry as its target
    moves from one to the other and back, to another place on the page, and as the
    target's own element is carried into a thread and back, and stands on a control
    that presses the entry and answers its widget's question."""
    page = open_page(request.getfixturevalue(engine), serve(SUGGESTION_PAGE))
    open_movers(page, serve)
    on_page = page.locator('[data-lf-margin-for="h"] [data-lf-margin-entry-key="go"]')
    in_thread = page.locator(IN_THREAD)
    elsewhere = page.locator(
        '[data-lf-margin-for="insert"] [data-lf-margin-entry-key="go"]'
    )
    carried = page.locator(
        '[data-lf-margin-for="carried"] [data-lf-margin-entry-key="go"]'
    )
    question = re.compile(r"question:widget:sug-m")

    margins_laid_out(page)
    on_page.focus()
    expect(on_page).to_be_focused()
    expect(on_page).to_have_attribute("data-lf-key-scope", question)
    presses = 0
    for move, control in (
        ("window.lfMover('thread')", in_thread),
        ("window.lfMover('page')", on_page),
        ("window.lfMover('elsewhere')", elsewhere),
        ("window.lfMover('carried')", carried),
        ("window.lfCarry(true)", in_thread),
        ("window.lfCarry(false)", carried),
    ):
        page.evaluate(f"() => {move}")
        expect(control).to_have_count(1)
        expect(control).to_be_focused()
        expect(control).to_have_attribute("data-lf-key-scope", question)
        page.keyboard.press("Enter")
        presses += 1
        page.wait_for_function("n => window.lfMoverPresses.length === n", arg=presses)
        assert page.evaluate("() => window.lfMoverPresses") == ["go"] * presses
    # The question's keys answer it from the control, as on the widget.
    page.keyboard.press("1")
    expect(page.locator(".lf-fp-view lf-suggestion#sug-m")).to_have_attribute(
        "data-lf-state", "accept"
    )


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_focus_asked_as_a_target_moves_lands_where_it_asks(request, serve, engine):
    """A contributor that moves its entries' target between the page and a thread, keeps
    the entry the user is on and asks for another puts the user where it asked, whichever
    way the target moves. The order the two land in gives this end even without the ask
    outranking the entry's own control (`owedPlace`); the panel leaving the user to the
    ask, which that rule decides, is
    `test_a_press_on_a_message_widget_s_control_lands_only_where_it_asks`."""
    page = open_page(request.getfixturevalue(engine), serve(SUGGESTION_PAGE))
    open_movers(page, serve)
    page.evaluate("() => { window.lfMoverAlso = true; window.lfMover('page'); }")
    margins_laid_out(page)
    on_page = page.locator('[data-lf-margin-for="h"] [data-lf-margin-entry-key="go"]')
    on_page.focus()
    expect(on_page).to_be_focused()
    page.evaluate("() => window.lfMover('thread', 'next')")
    in_thread = page.locator(
        '.lf-fp-view [data-lf-margin-for="sug-m"] [data-lf-margin-entry-key="next"]'
    )
    expect(in_thread).to_be_focused()
    page.evaluate("() => window.lfMover('page', 'go')")
    expect(on_page).to_be_focused()


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_user_handed_to_a_thread_and_gone_is_left_where_they_went(
    request, serve, engine
):
    """A user the mover's control hands to the thread, who then leaves it, stays where
    they went when the row the control left draws again."""
    page = open_page(request.getfixturevalue(engine), serve(SUGGESTION_PAGE))
    open_movers(page, serve)
    margins_laid_out(page)
    page.locator('[data-lf-margin-for="h"] [data-lf-margin-entry-key="go"]').focus()
    page.evaluate("() => window.lfMover('thread')")
    expect(page.locator(IN_THREAD)).to_be_focused()
    page.evaluate("() => document.activeElement.blur()")
    page.evaluate(
        "() => { window.lfStayKeys = ['stay', 'more']; window.lfStayer.update(); }"
    )
    expect(
        page.locator('[data-lf-margin-for="h"] [data-lf-margin-entry-key="more"]')
    ).to_have_count(1)
    assert page.evaluate("() => document.activeElement === document.body")


def test_a_focus_asked_for_an_unshown_entry_lapses_once_the_user_moves_on(
    browser, serve
):
    """A focus asked for an entry no surface shows doesn't keep the user the row would
    put back once they have acted since."""
    fixture = leaf_page("Lapsed focus", '<p id="target">Review this.</p>')
    page = open_page(browser, serve(fixture))
    resized(page, 1440, 900)
    page.evaluate(
        """async () => {
          const {registerContribution} = await window.__lfCheckApi();
          let keys = ['go', 'stay'];
          const registration = registerContribution({
            key: 'asker', target: document.getElementById('target'),
            read: () => ({entries: keys.map(key =>
              ({key, glyph: key[0].toUpperCase(), label: `Act ${key}`}))}),
            activate: () => {},
          });
          window.lfAskMissing = () => registration.focus('missing', 'move');
          window.lfKeep = (next) => {
            keys = next;
            registration.update();
          };
        }"""
    )
    margins_laid_out(page)
    row = page.locator('[data-lf-margin-for="target"]')
    page.evaluate("() => window.lfAskMissing()")
    row.locator('[data-lf-margin-entry-key="go"]').click()
    row.locator('[data-lf-margin-entry-key="go"]').focus()
    page.evaluate("() => window.lfKeep(['stay'])")
    expect(row.locator('[data-lf-margin-entry-key="stay"]')).to_be_focused()


def test_a_focus_asked_with_an_update_lands_where_it_asks(browser, serve):
    """A contribution that replaces the entries under the user and asks for one of the
    new ones puts the user there, not where the row would put a user it dropped."""
    fixture = leaf_page("Asked focus", '<p id="target">Review this.</p>')
    page = open_page(browser, serve(fixture))
    resized(page, 1440, 900)
    page.evaluate(
        """async () => {
          const {registerContribution} = await window.__lfCheckApi();
          let keys = ['go'];
          const registration = registerContribution({
            key: 'asker', target: document.getElementById('target'),
            read: () => ({entries: keys.map(key =>
              ({key, glyph: key[0].toUpperCase(), label: `Act ${key}`}))}),
            activate: () => {},
          });
          window.lfAsk = (next, focus) => {
            keys = next;
            registration.update({focus});
          };
        }"""
    )
    margins_laid_out(page)
    row = page.locator('[data-lf-margin-for="target"]')
    row.locator('[data-lf-margin-entry-key="go"]').focus()
    page.evaluate("() => window.lfAsk(['a', 'b'], 'b')")
    expect(row.locator('[data-lf-margin-entry-key="b"]')).to_be_focused()


@pytest.mark.watch_shifts
def test_a_margin_row_is_unseen_until_its_first_placement_lands(browser, serve):
    """A new row keeps its measurable box without painting at the viewport origin."""
    page = open_page(browser, serve(PANEL_PAGE))
    rendered(page)
    unplaced = page.evaluate(
        """async () => {
          const {registerContribution, whenApplicationRegionsPresented} =
            await window.__lfCheckApi();
          await new Promise(requestAnimationFrame);
          const registration = registerContribution({
            key: 'first-placement', target: document.querySelector('#how-cap'),
            read: () => ({entries: [{
              key: 'act', icon: 'dot', label: 'New margin action'
            }]}), activate: () => {}
          });
          // The annotations presenter draws the row; placement comes in a
          // later task.
          await whenApplicationRegionsPresented(['annotations']);
          const row = registration.control('act', 'margin')
            .closest('.lf-margin-cluster');
          const rect = row.getBoundingClientRect();
          return {place: row.dataset.lfPlace ?? null,
            visibility: getComputedStyle(row).visibility,
            width: rect.width, height: rect.height};
        }"""
    )
    assert unplaced["place"] is None
    assert unplaced["width"] > 0 and unplaced["height"] > 0
    assert unplaced["visibility"] == "hidden"
    margins_laid_out(page)
    host = page.locator('[data-lf-margin-for="how-cap"]')
    expect(host).to_have_attribute("data-lf-place", re.compile("rail|pin"))
    expect(host.get_by_role("button", name="New margin action")).to_be_visible()


@pytest.mark.watch_shifts
def test_a_margin_row_leaves_with_its_target_before_the_next_paint(
    browser, serve, subtests
):
    """A row leaves with its anchored box; a move within one task keeps it.

    Each kind of target stands in a holder of its own on one page, and each case ends
    by removing its holder. Nothing stands below the last holder, so taking the cases
    from the foot of the page up moves nothing the shift watch reads."""
    kinds = ("box", "shadow", "contents")
    holders = []
    for kind in kinds:
        paragraph = '<p style="margin:0">The final target.</p>'
        target = (
            f'<div id="target-{kind}" style="display:contents">{paragraph}</div>'
            if kind == "contents"
            else paragraph.replace("<p ", f'<p id="target-{kind}" ')
        )
        holders.append(f'<div id="holder-{kind}" style="height:120px">{target}</div>')
    page = open_page(
        browser,
        serve(
            leaf_page("Target lifetime", "<h1>Target lifetime</h1>" + "".join(holders))
        ),
    )
    for kind in reversed(kinds):
        with subtests.test(target_kind=kind):
            page.evaluate(
                """async kind => {
              const {registerContribution} =
                await window.__lfCheckApi();
              const holder = document.getElementById(`holder-${kind}`);
              const target = document.getElementById(`target-${kind}`);
              if (kind === 'shadow') holder.attachShadow({mode: 'open'}).append(target);
              const anchor = kind === 'contents' ? target.firstElementChild : target;
              window.lifetime = {kind, holder, target, anchor, parent: anchor.parentNode,
                contribution: registerContribution({
                  key: `target-lifetime-${kind}`, target,
                  read: () => ({entries: [{
                    key: 'action', icon: 'dot', label: `Target action ${kind}`
                  }]}), activate: () => {}
                })};
            }""",
                kind,
            )
            margins_laid_out(page)
            action = page.get_by_role("button", name=f"Target action {kind}")
            expect(action).to_be_visible()
            stayed_visible = page.evaluate(
                """async () => {
              lifetime.row = lifetime.contribution.control('action', 'margin')
                .closest('.lf-margin-cluster');
              const destination = document.createElement('div');
              destination.style.display = 'contents';
              lifetime.parent.append(destination);
              lifetime.anchor.remove();
              destination.append(lifetime.anchor);
              lifetime.parent = destination;
              await Promise.resolve();
              return lifetime.row.checkVisibility();
            }"""
            )
            assert stayed_visible
            margins_laid_out(page)
            expect(action).to_be_visible()
            still_visible = page.evaluate(
                """async () => {
              lifetime.anchor.remove();
              await Promise.resolve();
              return lifetime.row.checkVisibility();
            }"""
            )
            assert not still_visible
            rendered(page)
            expect(action).to_be_hidden()
            page.evaluate("""() => {
              if (lifetime.target.style.display === 'contents')
                lifetime.anchor = lifetime.anchor.cloneNode(true);
              lifetime.parent.append(lifetime.anchor);
            }""")
            margins_laid_out(page)
            expect(action).to_be_visible()
            ancestor_visible = page.evaluate(
                """async () => {
              lifetime.holder.remove();
              await Promise.resolve();
              return lifetime.row.checkVisibility();
            }"""
            )
            assert not ancestor_visible
            rendered(page)
            expect(action).to_be_hidden()


def test_every_pin_entry_shares_its_face_and_keeps_its_behavior(browser, serve):
    """The pin face marks placement; status, actions and disclosures keep their meanings."""
    source = leaf_page(
        "Pin controls",
        """
<h1>Pin controls</h1>
<p id="discussion">Check the feeder schedule.</p>
<p>Schedule:
  <lf-suggestion id="schedule">
    <lf-old>Refill each morning.</lf-old>
    <lf-new>Refill when the camera shows it half-empty.</lf-new>
  </lf-suggestion>
</p>
<lf-board id="packing">
  <lf-column id="ready" label="Ready">
    <lf-card id="map" label="Print the workshop map"><strong>Print the workshop map</strong></lf-card>
    <lf-card id="signs" label="Pack the direction signs"><strong>Pack the direction signs</strong></lf-card>
  </lf-column>
</lf-board>
""",
    ).replace("<body>", '<body data-rail="none">')
    events = [
        _comment_on("discussion"),
        _comment_on("schedule"),
    ]
    url = serve(source, events=events)
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "packing",
            "verb": "move",
            "detail": {"unit": "map", "value": "ready", "rank": "z"},
        },
    )
    page = open_page(browser, url)
    resized(page, 1440, 900)
    cluster = page.locator('[data-lf-margin-for="schedule"]')
    accept = cluster.locator("[data-lf-margin-entry-key=accept]")
    more = cluster.locator(":scope > .lf-margin-more")
    thread = page.locator('[data-lf-margin-for="discussion"] .lf-margin-marker')
    status = page.locator('.lf-margin-entry[data-lf-kinds="sent"]')
    read_face = """control => {
      const style = getComputedStyle(control);
      const icon = control.querySelector('.lf-margin-entry-icon, .lf-margin-entry-glyph');
      return {
        radius: style.borderRadius,
        background: style.backgroundColor,
        border: [style.borderTopWidth, style.borderTopColor],
        shadow: style.boxShadow,
        ink: getComputedStyle(icon).color,
      };
    }"""

    for scheme in ("light", "dark"):
        page.emulate_media(color_scheme=scheme)
        page.mouse.move(0, 0)
        margins_laid_out(page)
        controls = (status, accept, thread, more)
        faces = []
        for control in controls:
            expect(control).to_be_visible()
            expect(
                control.locator("xpath=ancestor::*[@data-lf-margin-for][1]")
            ).to_have_attribute("data-lf-place", "pin")
            faces.append(control.evaluate(read_face))
        inks = [face.pop("ink") for face in faces]
        assert faces == [faces[0]] * len(faces), faces
        assert faces[0]["radius"] == "6px 6px 6px 0px", faces[0]
        assert faces[0]["background"] == token_colour(page, "--lf-paper"), faces[0]
        assert faces[0]["border"] == ["1px", token_colour(page, "--lf-border")]
        # The glyphs keep what they say on the rail: Accept's tone, a thread's blue.
        assert inks == [
            token_colour(page, "--lf-ink-2"),
            token_colour(page, "--lf-ok-ink"),
            token_colour(page, "--lf-accent"),
            token_colour(page, "--lf-ink-2"),
        ], inks
        status.hover()
        assert status.evaluate(read_face) == {**faces[0], "ink": inks[0]}
        page.mouse.move(0, 0)

        more.click()
        reject = cluster.locator("[data-lf-margin-entry-key=reject]")
        expect(reject).to_be_visible()
        page.mouse.move(0, 0)
        page.keyboard.press("Tab")
        assert reject.evaluate(read_face) == {
            **faces[0],
            "ink": token_colour(page, "--lf-danger-ink"),
        }
        page.keyboard.press("Escape")

    expect(status).to_have_attribute("data-lf-behavior", "status")
    assert status.evaluate(
        "control => control.localName === 'span' && control.tabIndex < 0"
    )
    expect(status).to_have_css("cursor", "default")
    before = events_model.read_events(serve.page_dir)
    status.click()
    assert events_model.read_events(serve.page_dir) == before

    thread.focus()
    thread.press("Enter")
    expect(page.locator(".lf-margin-preview")).to_contain_text(events[0]["text"])
    page.keyboard.press("Escape")
    more.click()
    with sending(page, "reject the suggestion from its pin"):
        reject.press("Enter")
    expect(page.locator("#schedule")).to_have_attribute("data-lf-state", "reject")
    with sending(page, "undo the suggestion rejection"):
        page.keyboard.press("ControlOrMeta+z")
    with sending(page, "accept the suggestion from its pin"):
        accept.click()
    expect(page.locator("#schedule")).to_have_attribute("data-lf-state", "accept")


def test_shadow_targets_keep_common_shape_identity_and_composed_order(browser, serve):
    """Nested, sibling, and slotted targets follow their rendered order."""
    page = open_page(browser, serve(PANEL_PAGE))
    readings = page.evaluate(
        """async () => {
              const { registerContribution } =
                await window.__lfCheckApi();
          const makeRecord = label => {
            const shell = document.createElement('div');
            const root = shell.attachShadow({mode: 'open'});
            const target = document.createElement('p');
            target.textContent = `${label} target`;
            root.append(target);
            return {label, shell, target};
          };
          const first = makeRecord('first');
          const nested = makeRecord('nested');
          first.shell.shadowRoot.append(nested.shell);
          const second = makeRecord('second');
          const slottedShell = document.createElement('div');
          const slottedRoot = slottedShell.attachShadow({mode: 'open'});
          slottedRoot.innerHTML = '<slot name="b"></slot><slot name="a"></slot>';
          const makeSlottedRecord = (label, slot) => {
            const target = document.createElement('p');
            target.slot = slot;
            target.textContent = `${label} target`;
            return {label, shell: slottedShell, target};
          };
          const slotA = makeSlottedRecord('slot a', 'a');
          const slotB = makeSlottedRecord('slot b', 'b');
          slottedShell.append(slotA.target, slotB.target);
          const main = document.querySelector('main');
          main.append(first.shell, second.shell, slottedShell);
          const records = [slotA, nested, second, slotB, first];
          for (const record of records) {
            const {target} = record;
            const margin = registerContribution({key: record.label, target,
              read: () => ({entries: [{
                key: record.label, glyph: '!', label: `${record.label} controls`
              }]}), activate: () => {}});
            record.margin = margin;
          }
          await new Promise(done =>
            requestAnimationFrame(() => requestAnimationFrame(done))
          );
          const readings = [first, nested, second, slotA, slotB].map(
            ({label, shell, target, margin}) => {
            const controls = margin.control(label, 'margin');
            return {
            // A row says the target it acts for in its name.
            ownsTarget: Boolean(controls.closest('.lf-margin-cluster')
              ?.getAttribute('aria-label')?.includes(target.textContent)),
            inDocument: controls.getRootNode() === document,
            itemCount: shell.shadowRoot.querySelectorAll('.lf-margin-cluster').length,
            commonAction: controls.matches('.lf-margin-entry'),
            width: getComputedStyle(controls).width,
            minHeight: getComputedStyle(controls).minHeight,
            radius: getComputedStyle(controls).borderRadius,
          }});
          const testTargets = new Set(records.map(({target}) => target));
          const itemOrder = [...document.querySelectorAll(
              '.lf-margin-projection .lf-margin-cluster')]
            .map(item => [...testTargets].find((target) =>
              item.getAttribute('aria-label')?.includes(target.textContent)))
            .filter(Boolean)
            .map(target => target.textContent);
          records.forEach(({margin, shell}) => { margin.unregister(); shell.remove(); });
          return {readings, itemOrder};
        }"""
    )
    assert readings == {
        "readings": [
            {
                "ownsTarget": True,
                "inDocument": True,
                "itemCount": 0,
                "commonAction": True,
                "width": "32px",
                "minHeight": "32px",
                "radius": "6px",
            },
            {
                "ownsTarget": True,
                "inDocument": True,
                "itemCount": 0,
                "commonAction": True,
                "width": "32px",
                "minHeight": "32px",
                "radius": "6px",
            },
            {
                "ownsTarget": True,
                "inDocument": True,
                "itemCount": 0,
                "commonAction": True,
                "width": "32px",
                "minHeight": "32px",
                "radius": "6px",
            },
            {
                "ownsTarget": True,
                "inDocument": True,
                "itemCount": 0,
                "commonAction": True,
                "width": "32px",
                "minHeight": "32px",
                "radius": "6px",
            },
            {
                "ownsTarget": True,
                "inDocument": True,
                "itemCount": 0,
                "commonAction": True,
                "width": "32px",
                "minHeight": "32px",
                "radius": "6px",
            },
        ],
        "itemOrder": [
            "first target",
            "nested target",
            "second target",
            "slot b target",
            "slot a target",
        ],
    }


def page_annotation_action_source():
    return leaf_page(
        "Page-owned annotations",
        """
      <h1>Page-owned annotations</h1><p id="subject">A source for contributed actions.</p>
      <lf-draft id="draft"><pre>A draft to revise.</pre></lf-draft>
    """,
    ).replace("<body>", '<body data-annotations="page">')


def test_draw_mode_leaves_page_annotation_controls_usable(browser, serve):
    page = open_page(browser, serve(page_annotation_action_source()))
    page.locator("#subject").hover()
    page.keyboard.press("w")
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    edit = draft_control(page, "edit", "draft")
    assert cursor_over(page, edit) != "crosshair"
    edit.click()
    expect(page.locator("#draft leaf-text")).to_be_focused()
    press_draft_control(page, "cancel", "draft")
    expect(edit).to_be_visible()
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    expect(page.locator(".lf-drawing-pending")).to_have_count(0)


def test_a_row_leaving_renames_the_focused_row_after_it(browser, serve):
    """The name of the marker focus is on says where its row stands among the rows, so a
    listener's count stays true when another row leaves, though nothing else about the
    marker changed."""
    body = "<h1>Rows</h1>" + "".join(
        f'<p id="line-{n}">Line {n}, with a thread on it.</p>' for n in range(1, 4)
    )
    url = serve(leaf_page("Rows", body), events=[])
    roots = [
        append_command(serve.page_dir, _comment_on(f"line-{n}")) for n in range(1, 4)
    ]
    page = open_page(browser, live_url(url))
    resized(page, 1440, 900)
    last = page.locator('[data-lf-margin-for="line-3"] > .lf-margin-marker')
    last.focus()
    expect(last).to_have_attribute("aria-label", re.compile(r"3 of 3"))
    append_command(
        serve.page_dir, {"kind": "resolve", "author": "user", "thread": roots[0]["id"]}
    )
    told(page)
    expect(page.locator('[data-lf-margin-for="line-1"]')).to_have_count(0)
    # Read once the margin has laid out after the row left, not whenever a later
    # repaint of the marker's own row would rename it.
    rendered(page)
    assert re.search(r"\b2 of 2\b", last.get_attribute("aria-label") or ""), (
        last.get_attribute("aria-label")
    )


WEEKS = """{
  ariaLabel: "Sessions by week, rising from 4,100 to 9,300",
  x: {label: "week"},
  y: {label: "sessions"},
  marks: [
    Plot.dot(
      [4100, 5200, 8412, 9300].map((sessions, i) => ({week: i + 1, sessions})),
      {x: "week", y: "sessions"},
    ),
  ],
}"""
PICTURE_PARTS_PAGE = leaf_page(
    "parts of pictures",
    '<h1 id="t">Parts</h1>'
    + chart_markup("weeks", WEEKS).replace("<lf-chart ", '<lf-chart data-height="220" ')
    + '<lf-diagram id="flow"><pre>\ngraph LR\n'
    "  S[Start request] --> H[Handle request] --> U[Result]\n</pre></lf-diagram>",
)


def test_threads_on_two_parts_of_a_picture_stand_an_entry_each_tracing_its_part(
    browser, serve
):
    """Threads on two points of a chart, and on two nodes of a diagram, stand a margin
    entry each, named by its part as the comment box names it, and pointing at one
    marks that part alone rather than the picture: the ring round the chart's point,
    which the chart finds by its datum, and the frame the diagram's node is drawn in."""
    parts = {
        "weeks": ("point:0;x=2;y=5200", "point:0;x=3;y=8412"),
        "flow": ("node:S", "node:U"),
    }
    url = serve(
        PICTURE_PARTS_PAGE,
        events=[
            {**_comment_on(picture), "anchor": {"element": picture, "part": visual}}
            for picture, visuals in parts.items()
            for visual in visuals
        ],
    )
    page = open_page(browser, url)
    resized(page, 1440, 900)
    expect(page.locator("#weeks svg[role=img]")).to_be_visible()
    margins_laid_out(page)
    third_dot = page.locator("#weeks svg[role=img] [data-lf-plot=dot] circle").nth(2)
    traced = page.locator('[data-lf-mark~="hover"]')
    for picture, word, names, hovered, part in (
        (
            "weeks",
            "chart",
            ["week 2, sessions 5,200", "week 3, sessions 8,412"],
            "week 3, sessions 8,412",
            page.locator("#weeks .lf-chart-marks > circle:not(.lf-chart-aim)"),
        ),
        (
            "flow",
            "diagram",
            ["Start request", "Result"],
            "Result",
            page.locator('#flow g[data-id="U"] > rect'),
        ),
    ):
        markers = page.locator(
            f'.lf-margin-cluster[data-lf-margin-for="{picture}"] .lf-margin-marker'
        )
        expect(markers).to_have_count(2)
        assert sorted(
            markers.evaluate_all("nodes => nodes.map((n) => n.ariaLabel)")
        ) == sorted(f"Thread, {word} · {name}" for name in names)
        markers.and_(page.locator(f'[aria-label="Thread, {word} · {hovered}"]')).hover()
        expect(traced).to_have_count(1)
        assert traced.evaluate(
            "(node, parts) => parts.includes(node)", part.element_handles()
        ), picture
        if picture == "weeks":
            # Of the rings round the two commented points, the one round week 3.
            ring, dot = traced.bounding_box(), third_dot.bounding_box()
            assert ring and dot
            assert ring["x"] + ring["width"] / 2 == pytest.approx(
                dot["x"] + dot["width"] / 2, abs=1
            )
            assert ring["y"] + ring["height"] / 2 == pytest.approx(
                dot["y"] + dot["height"] / 2, abs=1
            )
        page.mouse.move(2, 2)
        expect(traced).to_have_count(0)


# Pictures whose next version draws the commented part elsewhere in a box of the same
# size: the diagram swaps its two boxes, and the timeline moves an event to its other
# lane. Each names the part, the element that draws it, and the two versions.
LANES = (
    '<lf-timeline id="steps" aria-label="Steps">'
    '<lf-lane label="First"><lf-event id="steps-a" at="0" label="Starts"></lf-event>{}'
    "</lf-lane>"
    '<lf-lane label="Second"><lf-event id="steps-c" at="4000" label="Ends"></lf-event>{}'
    "</lf-lane></lf-timeline>"
)
MOVED = '<lf-event id="steps-moved" at="2000" label="Moves"></lf-event>'
MOVED_PARTS = {
    "flow": (
        "node:B",
        '#flow g[data-id="B"]',
        '<lf-diagram id="flow"><pre>\ngraph TD\n  A[Alpha] --> B[Bravo]\n</pre></lf-diagram>',
        '<lf-diagram id="flow"><pre>\ngraph TD\n  B[Bravo] --> A[Alpha]\n</pre></lf-diagram>',
    ),
    "steps": (
        "event:steps-moved",
        '#steps [data-lf-event="steps-moved"]',
        LANES.format(MOVED, ""),
        LANES.format("", MOVED),
    ),
}


@pytest.mark.parametrize("picture", MOVED_PARTS)
def test_a_thread_s_margin_entry_follows_its_part_to_where_a_new_version_draws_it(
    browser, serve, picture
):
    """A new version of a diagram or a timeline that draws a commented part elsewhere
    in a box of the same size, so nothing resizes, moves the part's margin entry level
    with the part's new place: the picture says it moved its parts."""
    part, drawn, before, after = MOVED_PARTS[picture]
    url = serve(
        leaf_page("moved parts", '<h1 id="t">Parts</h1>' + before),
        packages=("default", "diagram", "timeline"),
        events=[{**_comment_on(picture), "anchor": {"element": picture, "part": part}}],
    )
    page = open_page(browser, live_url(url))
    resized(page, 1440, 900)
    marker = page.locator(
        f'.lf-margin-cluster[data-lf-margin-for="{picture}"] .lf-margin-marker'
    )
    expect(marker).to_have_count(1)
    level = """([marker, drawn]) => {
      const part = document.querySelector(drawn);
      const top = (node) => node.getBoundingClientRect().top;
      return part && Math.abs(top(marker) - top(part)) < 1 ? top(part) : null;
    }"""
    was = page.wait_for_function(
        level, arg=[marker.element_handle(), drawn]
    ).json_value()
    box = page.locator(f"#{picture}").bounding_box()
    # Nothing resizes, so what places the entry again is the picture saying its parts
    # moved (`lf-layout`) once it has drawn the part elsewhere.
    page.evaluate(
        """([picture, drawn, was]) => {
          window.__saidMoved = false;
          document.addEventListener("lf-layout", ({ target }) => {
            const part = document.querySelector(drawn);
            if (document.getElementById(picture).contains(target) && part)
              window.__saidMoved ||= part.getBoundingClientRect().top !== was;
          });
        }""",
        [picture, drawn, was],
    )
    source = (serve.page_dir / "index.html").read_text()
    note = stamp_page(serve.page_dir, source.replace(before, after), "Moved a part.")
    wait_for_revision(page, note["revision"])
    page.wait_for_function("() => window.__saidMoved")
    page.wait_for_function(
        f"(args) => {{ const top = ({level})(args); return top !== null && top !== args[2]; }}",
        arg=[marker.element_handle(), drawn, was],
    )
    assert page.locator(f"#{picture}").bounding_box() == box


def test_a_draft_on_a_chart_s_point_traces_the_point_after_the_chart_draws_again(
    browser, serve
):
    """A comment the user put away unsent on a chart's point has a margin entry of its
    own, which traces the point, and still traces it once the chart has drawn itself
    again for a narrower box, though no thread on the page names the chart."""
    page = open_page(browser, serve(PICTURE_PARTS_PAGE))
    resized(page, 1440, 900)
    chart = page.locator("#weeks")
    expect(chart.locator("svg[role=img]")).to_be_visible()
    dot = chart.locator("svg[role=img] [data-lf-plot=dot] circle").nth(2)

    def middle(locator):
        box = locator.bounding_box()
        assert box
        return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

    x, y = middle(dot)
    page.mouse.move(x - 2, y - 2)
    page.mouse.move(x, y)
    page.keyboard.down("Alt")
    page.mouse.click(x, y)
    page.keyboard.up("Alt")
    anchored_comment_box = page.locator(".lf-anchored-comment-box-draft")
    expect(anchored_comment_box).to_be_visible()
    page.keyboard.type("Why the jump?")
    page.keyboard.press("Escape")
    expect(anchored_comment_box).to_be_hidden()
    marker = page.locator('[data-lf-margin-for="weeks"] .lf-margin-marker')
    expect(marker).to_have_count(1)
    traced = page.locator("[data-lf-traced]")

    def traces_the_dot():
        marker.hover()
        expect(traced).to_have_count(1)
        assert traced.evaluate("node => Boolean(node.closest('.lf-chart-marks'))")
        assert middle(traced) == pytest.approx(middle(dot), abs=1)
        page.mouse.move(2, 2)
        expect(traced).to_have_count(0)

    traces_the_dot()
    svg = chart.locator("svg[role=img]")
    width = svg.get_attribute("width")
    # The chart's box narrows with the window as it was, as when a pane beside it opens.
    chart.evaluate("el => { el.style.width = '500px'; }")
    expect(svg).not_to_have_attribute("width", width)
    rendered(page)
    traces_the_dot()


def test_a_row_follows_words_rewrapped_as_the_margin_begins_watching_their_box(
    browser, serve
):
    """The boxes a new row's target stands among are watched from the pass that seats
    it. Where such a box's content narrows before the browser first reports it, as it
    does when its padding grows while the box keeps its size, its words rewrap and the
    row moves with them. No write the margin's page observer hears says so; that first
    report does."""
    words = " ".join(["Words that wrap across the box."] * 6)
    body = (
        '<h1>Narrowing</h1><section><p id="first">A row stands here.</p></section>'
        '<section><p id="box" style="box-sizing: border-box; width: 420px; '
        f'height: 480px; overflow: auto">{words} <span id="target" '
        'style="display: inline-block">The last words.</span></p></section>'
    )
    source = leaf_page("Narrowing", body, head='<style id="narrowing"></style>')
    page = open_page(browser, serve(source))
    resized(page, 1440, 900)
    register = """async (id) => {
      const {registerContribution} = await window.__lfCheckApi();
      registerContribution({key: id, target: document.getElementById(id),
        read: () => ({entries: [{key: 'go', label: 'Go',
          icon: 'check'}]}), activate() {}});
    }"""
    page.evaluate(register, "first")
    expect(page.locator('[data-lf-margin-for="first"]')).to_have_count(1)
    margins_laid_out(page)
    # The page's own stylesheet narrows the box in the pass that seats the new row,
    # after that pass read the box and before the browser first reports it: a write the
    # margin's page observer does not hear.
    page.evaluate("""() => document.addEventListener('lf-margin-layout', () => {
      document.getElementById('narrowing').textContent =
        '#box { padding-inline-start: 200px; }';
    }, {once: true})""")
    page.evaluate(register, "target")
    row = page.locator('[data-lf-margin-for="target"]')
    expect(row).to_have_count(1)
    rendered(page)
    top = "row => row.getBoundingClientRect().top"
    seated = row.evaluate(top)
    margins_laid_out(page)
    assert row.evaluate(top) == seated
