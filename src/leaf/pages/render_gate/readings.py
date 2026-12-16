"""Browser probe readings for the settled page, the width sweep, the advice read from
the sweep and from the desktop page, and the finding each becomes.

Presentation readings here refuse faults the page author can fix by editing the page.
A broken output contract also refuses the version, with its producing implementation
identified by data_contracts.output_findings. Qualitative package presentation advice
belongs in widget_quality; readings of Leaf's own chrome or theme belong in the suite,
which holds Leaf's half."""

import json
import re
from dataclasses import dataclass
from itertools import pairwise

from leaf.base.findings import Finding
from leaf.log.projection import (
    page_reading,
    retirement_holders,
    retirement_outcomes,
)
from leaf.pages.render_gate.scheme import unready_finding
from leaf.source.reading import SourceReading
from leaf.source.registry.contract import (
    is_element_name,
    retirement_slots,
)
from leaf.source.render_checks import (
    PageNotReady,
    evaluate_probe,
    one_frame,
    rendered,
    start_near_work,
    wait_for_probe,
)
from leaf.source.structure import GLOBAL_ATTRIBUTES, SourceDocument

# A probe's arguments cross as JSON, so a node only CDP can name is handed to the
# `issueNode` probe as the receiver of a call made on the node itself. A cross-origin
# frame withholds where its node stands, so the page's issue there has no place.
_ISSUE_NODE = (
    "function () { const view = (this.ownerDocument ?? this).defaultView;"
    " let driver; try { driver = view.top.__leafRenderDriver; } catch (error) {"
    " if (error.name === 'SecurityError') return {at: '', owned: true}; throw error; }"
    " return driver.call({name: 'issueNode', args: [this]}); }"
)


def _issue_fields(value, key=""):
    """Every scalar in an issue's details as (key, value), however deeply nested."""
    if isinstance(value, dict):
        for inner, item in value.items():
            yield from _issue_fields(item, inner)
    elif isinstance(value, list):
        for item in value:
            yield from _issue_fields(item, key)
    else:
        yield key, value


class DevtoolsIssues:
    """The issues Chrome raises in DevTools' Issues panel for one page.

    Chrome says some things only there and never in the console: a lazy image that
    holds no room, a blocked or mixed-content request, a deprecated API, a form field
    autofill cannot identify. The headless shell the suite runs raises Blink's issues
    but not the autofill layer's.
    Listening starts before navigation; the reading is taken once the page settles,
    when the probe that locates a node has loaded. Each is advice: an issue's code
    names Chrome's lint, and a request that actually fails also reaches the console
    as an error, which refuses the page. An issue about a node that has left the page
    is about nothing the reader sees, so it is passed over: Leaf's root draws the body
    again in place of the one the browser parsed (`runtime/records/leaf-root.js`), and
    Chrome raises the issue again on the node it draws. Firefox keeps no such panel,
    so a page the check draws in Firefox (`browser.launch_browser`) reads none."""

    def __init__(self, page):
        self._raised = []
        if page.context.browser.browser_type.name != "chromium":
            return
        self._cdp = page.context.new_cdp_session(page)
        self._cdp.on(
            "Audits.issueAdded", lambda event: self._raised.append(event["issue"])
        )
        self._cdp.send("Audits.enable")

    def _node(self, backend_id: int) -> dict | None:
        """Where the node is and whether the page owns it, or None where it has left
        the page, as a node of a frame that no longer stands has."""
        from playwright.sync_api import Error as PlaywrightError

        try:
            node = self._cdp.send("DOM.resolveNode", {"backendNodeId": backend_id})
        except PlaywrightError:
            return None
        # Preserve the actual node for the ownership reading. Lifting a shadow
        # input to its iframe first would turn a control's issue into the page's.
        return self._call(node["object"], _ISSUE_NODE, by_value=True)["value"]

    def _call(self, receiver: dict, function: str, *, by_value: bool) -> dict:
        answer = self._cdp.send(
            "Runtime.callFunctionOn",
            {
                "objectId": receiver["objectId"],
                "functionDeclaration": function,
                "returnByValue": by_value,
            },
        )
        if "exceptionDetails" in answer:
            raise RuntimeError(
                "locating a DevTools issue's node failed: "
                + answer["exceptionDetails"]["exception"]["description"]
            )
        return answer["result"]

    def findings(self) -> list[Finding]:
        """Each issue about something the page owns, where it is and what it names.

        Details differ by issue type, so every scalar is kept except the protocol's
        handles, which name nothing a reader can find in the source; the first node
        handle is located instead."""
        found = []
        for issue in self._raised:
            fields = list(_issue_fields(issue["details"]))
            nodes = [v for k, v in fields if k == "nodeId" or k.endswith("NodeId")]
            details = [[k, v] for k, v in fields if not k.endswith("Id") and v != ""]
            node = self._node(nodes[0]) if nodes else None
            if nodes and (node is None or not node["owned"]):
                continue
            found.append(
                Finding(
                    "devtools-issue",
                    node["at"] if node else "",
                    {"issue": issue["code"], "details": details},
                )
            )
        return list(dict.fromkeys(found))


@dataclass(frozen=True, slots=True)
class _PageContext:
    page: object
    errors: list
    registry: dict
    declarations: dict
    # The page's log as logged (`GET /api/events`), which the state answer holds only
    # the part of a tab reads.
    log: list
    markup: str
    here: int
    replayed: bool
    unsettled: list
    devtools: DevtoolsIssues


def _retired_holders(context: _PageContext) -> list[dict]:
    """Each settlement holder on the page with the outcome the file's reading gives it
    and the slots that outcome retires, for `retiredSlots` to hold the page to.

    The expected outcomes are the file's, scoped to each holder's own relation:
    `retirement_outcomes` folds any verb that retires somewhere in the vocabulary, so a
    verb of that name on a family it settles nothing of decides nothing here — the
    browser's write reads the per-holder relation, and a comparison against anything
    wider would fail a page both sides are right about."""
    slots = retirement_slots(context.registry)
    if not slots:
        return []
    reading = page_reading(
        SourceReading(SourceDocument(context.markup), context.registry),
        context.log,
        context.here,
    )
    outcomes = retirement_outcomes(reading.projection.actions)
    holders = []
    for h in retirement_holders(reading.document, context.registry):
        declared = slots[h["tag"]]
        outcome = outcomes.get(h["id"])
        if outcome not in declared:
            outcome = None
        holders.append(
            {
                "tag": h["tag"],
                "id": h["id"],
                "outcome": outcome,
                "slots": sorted(declared.get(outcome, ())),
            }
        )
    return holders


def _page_findings(context: _PageContext) -> list[Finding]:
    """Every finding read from the settled page."""
    page = context.page
    unmarkable = evaluate_probe(page, "unmarkableElements")
    retired = []
    # Behind the caught-up wait: the settlement mark is replay's own write, so a
    # reading taken earlier asks after paint the page has not been asked to make
    # yet. Before the widget readings, whose replay is the last.
    if context.replayed and (holders := _retired_holders(context)):
        retired = evaluate_probe(page, "retiredSlots", holders)
    found = [*context.errors, *_widget_findings(context)]
    found += map(Finding.read, unmarkable)
    found += context.devtools.findings()
    found += map(Finding.read, retired)
    found += context.unsettled
    found += (Finding.read(block) for block in evaluate_probe(page, "uncolouredCode"))
    found += _unreduced_motion(page)
    return found


def _unreduced_motion(page) -> list[Finding]:
    """Advice naming page content that keeps animating once the reader asks for less
    motion, which Leaf leaves to the page (state.css). Read last, since setting the
    preference stops Leaf's own motion for the readings after it. Read in Chromium
    only: Playwright 1.65 sets no reduced-motion preference in Firefox over WebDriver
    BiDi, whose `matchMedia` goes on answering no, and refuses the call outright on a
    page holding a frame ("invalid argument")."""
    if page.context.browser.browser_type.name != "chromium":
        return []
    page.emulate_media(reduced_motion="reduce")
    one_frame(page)
    found = [Finding.read(m) for m in evaluate_probe(page, "unreducedMotion")]
    page.emulate_media(reduced_motion="null")
    return found


def _widget_findings(context: _PageContext) -> list[Finding]:
    """The readings of what widgets render, wherever they are drawn: the page, and an
    open thread's messages (`thread_findings`)."""
    page = context.page
    declarations = context.declarations
    replayed = context.replayed
    invalid_paints = evaluate_probe(page, "invalidPaints")
    tiny = evaluate_probe(page, "tinyBoxes", declarations)
    # Words a widget's own chrome holds with nothing saying whose they are.
    unreachable = evaluate_probe(page, "unreachableWords")
    undeclared_attrs = []
    relative = []
    # Behind the caught-up wait, because reconciliation is one of the two writers: a
    # widget's render states one declared fact whole, and a record form is exactly the
    # attribute it may state that fact in. A page that never caught up is already
    # reported there and read no further.
    if replayed:
        undeclared_attrs = undeclared_attributes(page, declarations)
        # Last: set the complete state again to prove idempotence, against the same
        # settled projection the read-only probes before it observed.
        evaluate_probe(page, "replayStates")
        wait_for_probe(page, "replayDrawn")
        relative = evaluate_probe(page, "relativeReplays")
    # The replay above can resize what an observer watches. Chrome
    # delivers that notice in the next rendering turn, so closing on the write
    # would call an attempt complete before its last error channel had spoken.
    one_frame(page)
    found = list(map(Finding.read, invalid_paints))
    if tiny:
        found.append(Finding("tiny-boxes", values={"boxes": tiny}))
    found += map(Finding.read, unreachable)
    # One mistake is on every instance, so one finding per tag and attribute.
    found += {(u["tag"], u["attr"]): Finding.read(u) for u in undeclared_attrs}.values()
    found += map(Finding.read, relative)
    return found


def undeclared_attributes(page, declarations: dict) -> list[dict]:
    """Each attribute on a widget in `page` that its entry in `declarations` doesn't
    name and that isn't one of HTML's global attributes (`undeclaredAttrs`)."""
    return evaluate_probe(page, "undeclaredAttrs", declarations, GLOBAL_ATTRIBUTES)


def thread_findings(context: _PageContext, known: list[Finding]) -> list[Finding]:
    """The widget readings of each thread whose messages hold HTML, read with that
    thread open, less what `known` already reports.

    A message's widgets render only where its thread is drawn, and the page draws one
    thread at a time: in its margin card, or in the floating panel's thread view where
    nothing on the page shows it. So each such thread is opened where a reader would
    find it, and the widget readings run again. The page's own widgets answer the same
    each time, so a finding is reported once. A page with no such thread pays one
    reading."""
    page = context.page
    found = dict.fromkeys(known)
    for thread in evaluate_probe(page, "threadsHoldingMarkup"):
        evaluate_probe(page, "openThreadToCheck", thread)
        wait_for_probe(page, "threadOpening", thread)
        answer = evaluate_probe(page, "threadOpening", thread)
        if not answer["shown"]:
            error = answer.get("error", "nothing drew it")
            values = {"thread": thread, "error": error}
            found[Finding("thread-not-drawn", values=values)] = None
        else:
            rendered(page)
            # Opening the thread mounts its messages' widgets, a live sample among
            # them, so the readings wait for the work they start as the first do.
            try:
                start_near_work(page, fixed_server=True)
            except PageNotReady as error:
                found[unready_finding(error)] = None
                continue
            wait_for_probe(page, "pageSettled")
            found.update(dict.fromkeys(_widget_findings(context)))
    return [finding for finding in found if finding not in known]


def _keyed(records: list) -> dict[tuple[str, str], Finding]:
    """Width-dependent readings, such as misplaced boxes and clipped controls,
    each keyed by its element's place and kind, dropping the internal `place`
    sweep key from the resulting finding. Covered words name the places of both
    elements as theirs."""
    return {
        (json.dumps(record["place"], sort_keys=True), record["code"]): Finding.read(
            {k: v for k, v in record.items() if k != "place"}
        )
        for record in records
    }


def _overflow(overflow: int, misplaced: list) -> dict[tuple[str, str], Finding]:
    """The sideways readings at one width, each keyed by its element's place and kind."""
    found = {}
    if overflow > 0:
        found["<root scrollport>", "page-scrolls"] = Finding(
            "page-scrolls", values={"past": overflow}
        )
    return found | _keyed(misplaced)


# The widths the sweep takes a loaded page through: a version is read across every
# width from the narrowest phone to a wide desktop window, not only at the desktop
# window it loaded at. A grid that stacks at one width can leave its narrow track
# narrower than what it holds just above it, and the margin content arrives above the
# desktop viewport.
SWEEP_WIDTHS = range(360, 1921, 40)
# The narrowest desktop width. Swept reachability faults standing strictly below this
# width downgrade to `advice` unless a phone or narrow viewport is active or targeted
# (`swept_faults`, `command.narrow_viewed`).
DESKTOP_MIN_WIDTH = 768


def settle_at(page, width: int, height: int) -> None:
    """Resize the loaded page and stand it at its top, as a load at that size opens.

    A resize that reflows the page scrolls it, as the browser and the runtime keep the
    words in view where they were: the stacked workspace pages stood 169px down by
    360px, and rust-sort over 1000px down at 680px, with their sticky header over the
    words beneath it. So once the resize has settled the page jumps back to its top,
    without the smooth scrolling a page can ask for, which would still be on its way
    when the reading is taken.

    The motion the resize started is finished first (`finishMoving`, runtime.js), so
    the reading is the page it ends on."""
    page.set_viewport_size({"width": width, "height": height})
    # What the resize set moving in script (an observer, the layout that observer's
    # write causes, and whatever that chains into) has run and been laid out.
    rendered(page)
    finished = evaluate_probe(page, "finishMoving")
    if (
        page.evaluate(
            "() => { const down = scrollY;"
            " scrollTo({ top: 0, left: 0, behavior: 'instant' }); return down; }"
        )
        or finished
    ):
        rendered(page)


def open_widgets(registry: dict) -> list[str]:
    """The widgets whose content is the page's own markup or members."""
    return [
        tag
        for tag, entry in registry.items()
        if is_element_name(tag) and entry.get("content") in ("markup", "members")
    ]


def sweep(page, widths, open_tags) -> list[tuple[int, dict]]:
    """The loaded page's geometry (`geometryReading`) at each of `widths`, in the order
    given, at the page's height.

    Resizes the loaded page rather than rendering it again. Callers walk in steps,
    widest first, so a layout script settles from the width before: a jump from
    the desktop's width straight to 360px left an lf-shot laid out for the desktop for a frame
    under load, and the sweep read that frame."""
    height = page.viewport_size["height"]
    readings = []
    for width in widths:
        settle_at(page, width, height)
        readings.append((width, evaluate_probe(page, "geometryReading", open_tags)))
    return readings


@dataclass
class _SweepFault:
    widths: list[int]
    finding: Finding


def _swept(readings, faults) -> list[Finding]:
    """Each unbroken run of sweep steps a fault stands across, widest first, as the
    finding it reads at the narrowest of them with the widths the run spans.

    `faults` names each finding in one width's reading by a key, the element's place
    (locate.js) rather than its name, which two elements can share, and the finding's
    code. A fault that clears at some width and returns at a narrower one is two runs,
    each reported on its own. A window that narrows leaves less room for what the page
    holds, so a run's narrowest width is where its fault usually stands at its
    worst."""
    runs = []
    latest = {}
    for step, (width, reading) in enumerate(readings):
        for key, finding in faults(reading).items():
            last = latest.get(key)
            if last is not None and last[0] == step - 1:
                run = last[1]
                run.widths.append(width)
                run.finding = finding
            else:
                run = _SweepFault([width], finding)
                runs.append(run)
            latest[key] = (step, run)
    return [run.finding.but(widths=(min(run.widths), max(run.widths))) for run in runs]


# Maximum distinct change groups named in one arrangement screen's description.
MAX_ARRANGEMENT_CHANGES = 3


def _box_kind(at: str) -> str:
    """An element's shape without authored ids, so repeated boxes collapse."""
    return re.sub(r" id=[^>]+", "", at)


def arrangement_changes(readings) -> list[tuple[int, str, str]]:
    """Where the page's own arrangement changes, widest first, at the sweep's steps.

    For each step across which a flex or grid box of the page's own splits its children
    into rows differently, the narrowest swept width at which the wider arrangement still
    holds, the first box that changes (a selector), and a concise summary of what changes
    below it (`<div id=regions> 1+2 → 1+1+1`). Repeated boxes making the same transition
    collapse with their count, and changes past `MAX_ARRANGEMENT_CHANGES` are counted
    rather than listed."""
    changes = []
    for (high, above), (_low, below) in pairwise(readings):
        wide = {box["path"]: box for box in above["arrangement"]}
        narrow = {box["path"]: box["rows"] for box in below["arrangement"]}
        moved = [path for path, box in wide.items() if narrow.get(path) != box["rows"]]
        if moved:
            groups: dict[tuple[str, str, str], list[str]] = {}
            for path in moved:
                at = wide[path]["at"]
                before = wide[path]["rows"]
                after = narrow.get(path, "unarranged")
                groups.setdefault((_box_kind(at), before, after), []).append(at)
            items = list(groups.items())
            parts = [
                f"{ats[0]} {before} → {after}"
                + (f" (×{len(ats)})" if len(ats) > 1 else "")
                for (_, before, after), ats in items[:MAX_ARRANGEMENT_CHANGES]
            ]
            if len(items) > MAX_ARRANGEMENT_CHANGES:
                extra = sum(len(ats) for _, ats in items[MAX_ARRANGEMENT_CHANGES:])
                parts.append(f"and {extra} more")
            changes.append((high, moved[0], "; ".join(parts)))
    return changes


def swept_faults(samples, *, narrow_errors: bool = False) -> list[Finding]:
    """Sideways overflow, misplaced boxes and clipped content, clipped controls and
    covered words across the gate's geometry samples, with the widths each run spans
    and what it reads at the narrowest. Whether each fails the check is its code's
    (`findings._TEXT`), except that a failing run standing strictly below
    `DESKTOP_MIN_WIDTH` (768px) downgrades to `advice` unless `narrow_errors` is true
    (a phone or narrow viewport is active or targeted). A run reaching any desktop
    width (`>= 768px`) still fails the check, while a page that scrolls sideways or a
    box set past the column or its frame leaves every word in reach and advises at
    every width.

    `samples` are (width, `geometryReading`) pairs, two at the desktop's width, read as
    the page loaded and again in the sweep (`version._render_version_attempt`). A fault
    any of them reads stands at that width, as the first of them to read it says, so a
    fault read at several is one run."""

    def faults(reading):
        return (
            _overflow(reading["overflow"], reading["misplaced"])
            | _keyed(reading["contained"])
            | _keyed(reading["clipped"])
            | _keyed(reading["covered"])
        )

    def at_any(readings):
        found = {}
        for reading in readings:
            found = faults(reading) | found
        return found

    by_width = {}
    for width, reading in samples:
        by_width.setdefault(width, []).append(reading)
    runs = _swept(sorted(by_width.items(), reverse=True), at_any)
    if narrow_errors:
        return runs
    return [
        finding.but(advisory=True)
        if finding.refuses
        and finding.widths is not None
        and finding.widths[1] < DESKTOP_MIN_WIDTH
        else finding
        for finding in runs
    ]


# The advice below is read from the sweep, at every swept width, since a narrower window
# can draw a page worse than the desktop does. Each item names the widths it
# spans and what it reads at the narrowest. Which of those widths a page answers for is
# the author's call, so none of it refuses a version.


def squeezed_advice(readings) -> list[Finding]:
    """Advice naming each table that scrolls sideways with a cell wrapped, and each table
    that breaks a short name inside itself (`brokenNames`).

    The sweep is the reading's only home, and it takes in the desktop's width.
    Advice rather than a failure because the box still scrolls and every word in it
    stays in reach. For a table, what costs the reader is prose wrapped a word a line
    beside a scroller, and the remedy (a column fewer, shorter words, an identifier in
    `<code>`) is a choice of composition only the author can make. Its words say what
    the reader keeps and what hiding a column at the narrow width would take: authors
    told only the remedies chased the advice for up to eight render checks, hiding
    columns at phone widths, which a phone reader then missed."""
    return _swept(
        readings,
        lambda reading: _keyed([*reading["squeezed"], *reading["broken"]]),
    )


def shrunk_label_advice(readings) -> list[Finding]:
    """Advice naming each drawing whose fit to its box draws labels too small to read.

    Advice rather than a failure because the remedy is a choice of composition — larger
    labels, fewer of them, a narrower drawing, more room — that only the author can make,
    and a page that makes none of them still says everything it says."""

    def drawings(width, reading):
        threshold = reading["labels"]["threshold_px"]
        return {
            (json.dumps(d["place"], sort_keys=True), "shrunk-labels"): Finding(
                "shrunk-labels",
                d["at"],
                {
                    "threshold": threshold,
                    "labels": d["labels"],
                    "width": width,
                    "words": d["words"],
                    "drawn": d["drawn"],
                    "set": d["set"],
                },
            )
            for d in reading["labels"]["drawings"]
        }

    # The reading names no width, so each step's findings carry their own.
    return _swept(
        [(width, (width, reading)) for width, reading in readings],
        lambda stepped: drawings(*stepped),
    )


def preview_shift_advice(page) -> list[Finding]:
    """Advice naming each page-local control group (`<form method="dialog">` or authored
    `button[aria-pressed]` bar) whose controls shift their bar, resize the pressed
    control, or move sibling candidate controls when toggled at the desktop viewport
    (`render-checks/preview-shift.js`).

    Run last in the desktop sweep, because toggling controls can mutate page-local
    state that no control alone can restore."""
    plan = evaluate_probe(page, "previewShiftPlan")
    if not plan:
        return []
    found = []
    for form_index, entry in enumerate(plan):
        worst = None
        for action_index in range(entry["count"]):
            evaluate_probe(page, "previewShiftApply", form_index, action_index)
            rendered(page)
            shift = evaluate_probe(
                page, "previewShiftMeasure", form_index, action_index
            )
            if shift and (worst is None or shift["px"] > worst["px"]):
                worst = shift
        if worst is not None:
            found.append(Finding("preview-shift", entry["at"], worst))
    return found
