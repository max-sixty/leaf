"""Fold one document and one log into the reading a browser receives.

The document starts state and the log changes it, and every current-state
projection is that pair put through one construction. `read_served_page` builds
the complete server response from a `PageRead`: documents, events, a registry,
and a presence reading — no page directory, server, or browser. A test whose
subject is that reading calls it here with literal markup and a literal log.

What a fixture here cannot answer is anything a renderer decides. The reading is
what the runtime is handed, not what a widget module draws with it, so a claim
about a painted word, a node's identity across a poll, or an elapsed line a
browser clock advances stays in `test_render_*.py`.

A test of what the door refuses belongs with the door, on
`interact_support.ModelPage`, which states a page the same way for
`event_contracts.admitted_event`. The two divide by subject rather than by
machinery — a rule the door decides goes there, a reading the fold produces
comes here — and they state the page through the same class and compose the
same vocabulary through `model_layer`.

That is also why every command written here goes through that door on its way
into the log. A fold is only worth what its premise is worth, and a premise
assembled beside the door can be one the product would never have accepted: an
action naming a widget the page has not got, a `holds` on a widget that does
not take one, a coordinate written by hand rather than derived. Each of those
raises `EventRefused` instead of folding.

Every value the server would read from a file is a literal in this module, so a
reading it returns is caused by the markup and the log the test wrote and by
nothing else on the machine.
"""

from collections.abc import Mapping
from contextlib import contextmanager
from pathlib import Path

from interact_support import ModelPage, model_layer, served_state_error, served_thread

from leaf.base.files import document_descriptor, version_descriptors
from leaf.log.projection import page_reading
from leaf.log.replaced_versions import replaced
from leaf.records.event_contracts import admitted_event
from leaf.serving.served_state.context import PageRead
from leaf.serving.served_state.page import read_served_page
from leaf.serving.served_state.service import LivePage, PageStateService
from leaf.serving.served_state.tail import answer
from leaf.source.data import data_version, value_revision
from leaf.source.layer import served_layer
from leaf.source.reading import SourceReading
from leaf.source.structure import SourceDocument

NOW = "2026-09-19T12:00:00+00:00"

# A page nobody has claimed, as `presence.presence` reports one: the agent has
# declared nothing and no session holds it now. Written out because these are the
# facts a fold is allowed to see, and a fixture that reached for the real reading
# would bring the developer's own machine with it.
UNCLAIMED = {
    "status": {},
    "listening": False,
    "cursor": 0,
    "pending": 0,
    "agent": "Agent",
    "session_alive": None,
    "live_turn": None,
    "claim_session": None,
    "session_name": None,
    "turn": None,
    "turn_closed": None,
    "turn_opened": None,
    "working_since": None,
    "turn_takes_input": False,
    "input_wakes": False,
    "session_cwd": None,
}

# The page whose memory keeps the readings a fold names (`served_state.tail`). It is
# no directory, since a fold reads none.
FOLDED_PAGE = Path("folded-page")

# The Layouts that shape `main` (layouts.css), and None for a `main` with none.
PAGE_LAYOUTS = ("column", "workspace", None)

# The page's own grid that keeps an `aside` written after the body in view beside it,
# as page-layout.md, "A region kept in view", writes it: a page passes it as `head`
# to a `main` with no Layout holding the body's one box and then the `aside`.
KEPT_IN_VIEW = """<style>
main { display: grid; grid-template-columns: minmax(0, 1fr); gap: 2rem;
  align-items: start; }
@media (width >= 50rem) {
  main { grid-template-columns: minmax(0, 1fr) 18rem; }
  main > aside { position: sticky; top: calc(var(--lf-top) + 1rem);
    max-block-size: calc(100dvh - var(--lf-top) - 2rem); overflow-y: auto; }
}
</style>"""


def leaf_page(
    title: str, body: str, *, head: str = "", layout: str | None = "column"
) -> str:
    """A complete page carrying the presentation boundary every fixture shares. `layout`
    names the Layout `main` takes (`workspace` is `<main class="layout-workspace">`): the column,
    the Layout most pages take, unless the test says otherwise, and None for a `main`
    with no Layout at all."""
    if layout not in PAGE_LAYOUTS:
        raise ValueError(f"no page Layout layout-{layout}; one of {PAGE_LAYOUTS}")
    extra_head = f"{head}\n" if head else ""
    main = f'<main class="layout-{layout}">' if layout else "<main>"
    return f"""<!doctype html>
<html lang="en">
<head>
<title>{title}</title>
{extra_head}
</head>
<body>
{main}{body}</main>
</body>
</html>
"""


def served_data(sources: Mapping[str, tuple[str, object]], contract: str) -> dict:
    """The data a page holds whose sources each hold a value under `contract`, keyed
    by source to the run that wrote it and the value, as `data.read_data` reads them:
    each source's revision is its value's (`value_revision`), so a rerun of the same
    value keeps it, and the version is theirs together (`data_version`)."""
    readings = {
        source: {
            "contract": contract,
            "revision": value_revision(value),
            "run": run,
            "updated": NOW,
            "value": value,
        }
        for source, (run, value) in sources.items()
    }
    return {"version": data_version(readings), "sources": readings}


def served_reading(
    documents: dict[int, str] | str,
    events: tuple[dict, ...] | list[dict] = (),
    *,
    registry: dict | None = None,
    view_revision: int | None = None,
    presence: dict | None = None,
    data: dict | None = None,
    held: str | None = None,
) -> dict:
    """The `/api/state` reading of one page, folded in this process.

    `documents` holds the revisions available at this point, or one string for
    a single revision. The newest is active; `view_revision` also reads a historical
    document, through the same route as the browser. The reading is named and
    remembered as the page server names what it serves; `held` is the
    `browser.basis.key` of an earlier one, which makes the answer the changes since
    it where this process remembers it (`served_state.tail`).

    `events` are written the way a command states them. The log's own fields —
    `id` (`e1`, `e2`, … in written order, which is what a later event names its
    parent by), `seq`, `ts`, `author` (the user) and `revision` (1) — are filled
    where the test leaves them out.

    `presence` is the claim and watcher reading the fold sees, `UNCLAIMED` unless
    the case needs a page someone holds.

    Every reading is held to the served state's schema (`served_state_error`), so a
    field the fold serves and the schema doesn't declare fails the test that folds it.

    Each one then goes through the same append door the server admits it through,
    so what this folds is a log the page could really have. A command the door
    would refuse raises `EventRefused` here rather than folding: the fixture cannot
    state a premise the product would not have accepted. The work the agent has in hand is
    such a command too: a `start` naming a move or task, as `leaf task start`
    writes it. An `activation` is the publisher's own record, which no command may
    write, so it is stamped as the publisher appends one.
    """
    state = read_served_page(
        _fold(documents, events, registry=registry, presence=presence, data=data),
        view_revision=view_revision,
        include_history=True,
    ).state
    sent = answer(state, held, FOLDED_PAGE)
    assert (error := served_state_error(sent, ("Reading", "Tail"))) is None, error
    return sent


def served_answer(
    documents: dict[int, str] | str,
    events: tuple[dict, ...] | list[dict] = (),
    *,
    registry: dict | None = None,
    view_revision: int | None = None,
    presence: dict | None = None,
    data: dict | None = None,
) -> dict:
    """The whole `/api/state` answer, as the route composes it
    (`PageStateService.page_state`) from the inputs `served_reading` folds, and names
    it (`served_state.tail.answer`): the reading, the layer it was read under, no
    neighbouring pages, and a news token."""
    folded = _fold(documents, events, registry=registry, presence=presence, data=data)
    state = PageStateService(Path(), source=_FoldedPage(folded)).page_state(
        view_revision
    )
    sent = answer(state, None, FOLDED_PAGE)
    assert (error := served_state_error(sent, "answer")) is None, error
    return sent


def served_row(
    documents: dict[int, str] | str, events: tuple[dict, ...] | list[dict] = ()
) -> dict:
    """The row the page's server publishes for its neighbours and Leaf's Claude Code
    band (`PageStateService.activity_row`), from the inputs `served_reading` folds."""
    folded = _fold(documents, events)
    return PageStateService(Path(), source=_FoldedPage(folded)).activity_row()[0]


class _FoldedPage(LivePage):
    """A live page whose transaction reads a fold's inputs rather than a directory:
    no other page is live, and the news token names the fold's log."""

    def __init__(self, context: PageRead) -> None:
        self.context = context

    def other_pages(self) -> list[dict]:
        return []

    @contextmanager
    def state_read(self):
        yield self.context, f"fold-{len(self.context.events)}", None


def replaced_record(
    parsed: dict[int, SourceDocument], registry: dict, revision: int, log: list
) -> dict:
    """What publishing `revision` over `log` records of the version it replaces."""
    previous = max(number for number in parsed if number < revision)
    return replaced(
        page_reading(SourceReading(parsed[previous], registry), log, previous),
        SourceReading(parsed[revision], registry),
    )


def _fold(
    documents: dict[int, str] | str,
    events: tuple[dict, ...] | list[dict],
    *,
    registry: dict | None = None,
    presence: dict | None = None,
    data: dict | None = None,
) -> PageRead:
    """The inputs the server reads a page's state from, folded from `documents` and
    `events` as `served_reading` says."""
    if isinstance(documents, str):
        documents = {1: documents}
    parsed = {rev: SourceDocument(html) for rev, html in documents.items()}
    # The layer identity is fixed fixture input; the vocabulary is composed from
    # the same packages the page would install, without writing an installation.
    registry = {
        **(registry or model_layer()),
        "$layer": {"generation": "0" * 32, "packages": []},
    }
    data = data or {"version": "0" * 16, "sources": {}}
    door = ModelPage(documents=parsed, registry=registry, data=data)
    kinds = registry["$events"]["kinds"]
    log = []
    # Each revision after the first goes live as the server publishes it, by an
    # `activation` that records what the version it replaces held
    # (`replaced_versions`), ahead of every command made on it. A command keeps the
    # id its place among `events` gives it, so a test names it whatever goes live.
    unpublished = sorted(parsed)[1:]
    explicit = {
        command["revision"] for command in events if command.get("kind") == "activation"
    }

    def publish(through: int) -> None:
        while unpublished and unpublished[0] <= through:
            revision = unpublished.pop(0)
            if revision in explicit:
                continue
            log.append(
                {
                    "id": f"r{revision}",
                    "seq": len(log) + 1,
                    "ts": NOW,
                    "author": "page",
                    "kind": "activation",
                    "attention": False,
                    "revision": revision,
                    "publication": f"r{revision}-{'0' * 16}",
                    "replaced": replaced_record(parsed, registry, revision, log),
                }
            )

    for index, command in enumerate(events, 1):
        # Which envelope fields a kind carries is the kind's own declaration, so
        # the revision goes on only where the record has somewhere to put it: a
        # resolve or an undo names no document and is refused if handed one.
        carries = kinds.get(command.get("kind"), {}).get("record", {})
        publish(command.get("revision", 1))
        stamped = {"id": f"e{index}", "seq": len(log) + 1, "ts": NOW, "author": "user"}
        if "revision" in carries.get("properties", {}):
            stamped["revision"] = 1
        if command.get("kind") == "activation":
            # `event_contracts._publication_error` refuses it from any other writer.
            log.append(
                {
                    **stamped,
                    "attention": False,
                    "replaced": replaced_record(
                        parsed, registry, command["revision"], log
                    ),
                    **command,
                }
            )
            continue
        log.append(admitted_event(door, log, {**stamped, **command}))
    publish(max(parsed))
    active_revision = max(parsed)
    active = document_descriptor(
        active_revision,
        log,
        url=f"/revisions/r{active_revision}-{'0' * 16}.html",
        executable="0" * 64,
        activated_at=NOW,
    )
    readings = {
        rev: SourceReading(document, registry) for rev, document in parsed.items()
    }
    return PageRead(
        active=active,
        events=log,
        revisions=frozenset(parsed),
        revision=readings.__getitem__,
        registry=registry,
        # The fixture selects no package, so no page directory resolves one.
        stored_layer=lambda: served_layer(registry["$layer"], Path()),
        serve_layer=lambda metadata: served_layer(metadata, Path()),
        stored_data=lambda: data,
        bound_files=dict,
        versions=tuple(version_descriptors(log, parsed)),
        presence=presence or UNCLAIMED,
        now=NOW,
        taken=float(len(log) + 1),
    )


def reading(
    documents: dict[int, str] | str,
    events: tuple[dict, ...] | list[dict] = (),
    *,
    registry: dict | None = None,
    view_revision: int | None = None,
    data: dict | None = None,
) -> dict:
    """The semantic browser projection beside its page-wide work readings.

    Model assertions select from this view; wire consumers use `served_answer`
    for the complete `/api/state` answer.
    """
    state = served_reading(
        documents, events, registry=registry, view_revision=view_revision, data=data
    )
    return {
        **state["browser"],
        "activity": state["activity"],
        "workflows": state["workflows"],
    }


def threads(state: dict) -> dict:
    """Threads by id, as the panel is handed them."""
    return {thread["id"]: thread for thread in served_thread(state)["threads"]}


def projected(state: dict, revision: int) -> dict:
    """One revision's document projection, as the runtime applies it."""
    return state["views"][str(revision)]["document"]["projection"]
