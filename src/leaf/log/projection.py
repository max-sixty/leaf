"""Declaration-driven state and retirement projections."""

from dataclasses import dataclass
from functools import cached_property
from typing import NamedTuple

from leaf.base.schema import agent_name
from leaf.log.events import (
    InForce,
    ThreadStructure,
    event_coordinate,
    report_settlements,
    retractions,
    thread_structure,
)
from leaf.log.thread_context import thread_names, thread_widgets
from leaf.source.passages import EMPTY, Passages, enclosing_of, page_passages
from leaf.source.reading import SourceReading
from leaf.source.registry.contract import (
    decides,
    event_spec,
    retirement_slots,
    same_state_definition,
    same_state_operation,
    state_definition,
    state_specs,
)
from leaf.source.registry.kernel import verb_writers
from leaf.source.registry.schema import schema_error
from leaf.source.structure import SourceDocument, enclosing_widgets


def _reports(projection) -> list[dict]:
    if projection is None:
        return []
    unsettled = {
        event["id"]
        for entries in projection.reports.values()
        for event, _spec in entries
    }
    effective = {
        event["id"]
        for event, _spec in projection.desired.values()
        if event["kind"] == "report"
    }
    reports = []
    for _coordinate, (event, spec) in projection.classified.values():
        if event["kind"] != "report":
            continue
        reports.append(
            {
                "id": event["id"],
                "target": {"kind": "widget", "id": event["widget"]},
                "source": "report",
                "action": event["action"],
                "detail": event["detail"],
                "text": event["detail"]["text"] if spec.get("text") else None,
                "ts": event["ts"],
                "revision": event["revision"],
                "seq": event["seq"],
                "agent": agent_name(event),
                "session": event.get("session"),
                "disposition": (
                    "effective"
                    if event["id"] in effective
                    else "outranked"
                    if event["id"] in unsettled
                    else "settled"
                ),
            }
        )
    return reports


def canonical_reports(projection) -> list[dict]:
    """Normalize projected reports into the one report feed, in log order."""
    return sorted(_reports(projection), key=lambda report: report["seq"])


def enclosing_slot(rec: dict, registry: dict):
    """The innermost slot an element stands in and the widget whose decision
    retires it, or None where it stands in neither. The element itself counts:
    a slot's own id is the slot's, not the widget's around it."""
    for node in (rec, *enclosing_widgets(rec)):
        entry = registry.get(node["tag"]) or {}
        holder = node["holder"]
        if entry.get("retired-when") and holder and holder["tag"] in entry["owners"]:
            return node, holder
    return None


def retirement_holders(parser: SourceDocument, registry: dict) -> list:
    """Every widget the page carries that a decision can settle, and what each
    outcome would retire: {"id", "tag", "retires": {outcome → ids}}. An id
    belongs to a slot when the slot stands anywhere around it, found by walking
    out of the id rather than down from the widget, so a paragraph three
    elements deep in a slot is read like the slot's own.

    Every outcome the registry declares gets a set, carried in the markup or
    not: a suggestion that only inserts still retires its wrapper when accepted,
    and a structure built from the slots the page happens to hold would have
    nothing to license that with."""
    declared = retirement_slots(registry)
    holders = {}
    for rec in parser.lf_elements:
        wid = rec["attrs"].get("id")
        if wid and rec["tag"] in declared:
            holders[wid] = {
                "id": wid,
                "tag": rec["tag"],
                "retires": {outcome: set() for outcome in declared[rec["tag"]]},
            }
    for wid, rec in parser.holders.items():
        pair = enclosing_slot(rec, registry) if rec else None
        if pair is None:
            continue
        slot, holder = pair
        held = holders.get(holder["attrs"].get("id"))
        if held is not None:
            held["retires"][registry[slot["tag"]]["retired-when"]].add(wid)
    return list(holders.values())


NO_RECORD = object()

# The digits of a position record's rank (`registry.contract.RANK`).
_RANK_DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz"


def authored_rank(index: int) -> str:
    """The rank of the unit at `index` in its authored container."""
    return "z" * (index // 35) + _RANK_DIGITS[index % 35 + 1]


@dataclass(frozen=True)
class StateProjection:
    """The durable widget state declared by one page and log window.

    `absorbed` holds the moves this document absorbs (`move_absorbed`). An absorbed
    move still stands, as a written-back pick does, but no longer places its unit:
    the markup does.

    `in_force` holds every action that survives, neither taken back nor taken out by
    a version, by id, each as it stands (`events.InForce`): where a version rewrote a
    member of a set it records, the set without that member. `actions` is the newest
    of them at each coordinate. A browser withdrawing the one on top locally falls
    back to the next of these rather than judging survival again.

    A reading that asks about each widget in turn, such as the obligation
    inventory, reads that widget's coordinates through an index built once per
    projection (`actions_by_owner`, `desired_by_owner`, `desired_by_unit`), so its
    cost grows with the page rather than with the page times its widgets."""

    actions: dict
    reports: dict
    desired: dict
    report_settlements: dict
    classified: dict
    in_force: dict
    absorbed: frozenset = frozenset()

    @cached_property
    def actions_by_owner(self) -> dict[str, dict]:
        """Owner id → its coordinates in `actions` and what holds each, in
        `actions`' order."""
        index = {}
        for coordinate, held in self.actions.items():
            index.setdefault(coordinate[0], {})[coordinate] = held
        return index

    @cached_property
    def desired_by_owner(self) -> dict[str, list]:
        """Owner id → each of its coordinates in `desired` with the state standing
        there, `(coordinate, entry)`, in `desired`'s order."""
        index = {}
        for coordinate, entry in self.desired.items():
            index.setdefault(coordinate[0], []).append((coordinate, entry))
        return index

    @cached_property
    def desired_by_unit(self) -> dict[str, list]:
        """Unit id → the state standing at each of its coordinates, whatever their
        owner, in `desired`'s order."""
        index = {}
        for coordinate, entry in self.desired.items():
            index.setdefault(coordinate[1], []).append(entry)
        return index


class PageReading(NamedTuple):
    """One page document and the durable state folded against that exact source."""

    reading: SourceReading
    revision: int
    events: list
    projection: StateProjection

    @property
    def document(self) -> SourceDocument:
        return self.reading.document

    @property
    def registry(self) -> dict:
        return self.reading.registry

    @property
    def spoken(self) -> dict:
        return self.reading.spoken

    @property
    def within(self) -> dict:
        return self.reading.within

    @property
    def floors(self) -> dict:
        """What the versions through this revision took back (`retractions`)."""
        return retractions(self.events, self.revision)

    @property
    def logged_words(self) -> dict:
        """What the log in force changes in this page's words (`logged_words`)."""
        return logged_words(self.projection, self.document.ids)

    def passages(self) -> Passages:
        """The page's words as the user reads them, which `leaf thread create`
        quotes against."""
        return page_passages(self.document, self.registry, **self.logged_words)


class ThreadMarkupReading(NamedTuple):
    """The panel's thread markup and durable state as one document.

    No revision window bounds this projection, and no version takes its actions
    back: a version restates ids of its own, which no message's markup holds. The
    markup lives in the log rather than in a revision, so its actions read the whole
    thread window.
    """

    structure: ThreadStructure
    spoken: dict
    thread_by_name: dict
    thread_by_widget: dict
    projection: StateProjection

    @property
    def by_id(self) -> dict:
        return self.structure.by_id

    @property
    def elements(self) -> list[dict]:
        return [
            record
            for fragment in self.structure.fragments.values()
            for record in fragment.lf_elements
        ]

    def subject_thread(self, subject: dict) -> str | None:
        """The thread a workflow or report subject stands in: a thread subject is
        its own, a widget in a message is its thread's, and a page widget
        stands in none."""
        if subject["kind"] == "thread":
            return subject["id"]
        if subject["kind"] == "widget":
            return self.thread_by_widget.get(subject["id"])
        return None


def state_projection(
    events: list,
    byid: dict,
    spk: dict,
    registry: dict,
    upto,
) -> StateProjection:
    """Project user actions and agent reports onto owner-unit-verb coordinates.

    A verb declares one writer, so a coordinate holds actions or reports, never
    both. `actions` holds the last surviving user action per coordinate.
    `reports` keeps every live report there because stamping retires all of
    them. `desired` is the state that stands at each coordinate: its action, or
    its newest live report.

    Both writers share one classification pass over the window. They end by
    different facts: an undo or a note through `upto` restating what it rests on
    ends an action, each where it falls in the log (`events.InForce`), while a note
    settling a report ends that report. `report_settlements` retains the answer
    version for gate diagnostics; `classified` retains valid entries for other
    derived readings. Events apply where their admitted operation still matches
    the widget and their payload remains valid in its current domain. A domain
    may broaden without losing valid decisions. The log and captured document
    retain the original operation; changing a declaration never applies it to a
    different record or constructor."""
    settled = report_settlements(events, upto)
    reports = {}
    settlement_versions = {}
    classified = {}
    # Where each id sits is all the retraction test asks of a page, taken once for
    # the walk rather than per event; `InForce` decides each coordinate's winner.
    in_force = InForce(enclosing_of(spk))
    specs = {}
    # Each widget verb's current definition, read once for every event that names it.
    definitions = {}
    for event in events:
        if event["kind"] == "undo":
            in_force.withdraw(event["undoes"])
            continue
        if event["kind"] == "note":
            if upto is None or event["revision"] <= upto:
                in_force.restate(event)
            continue
        if event["kind"] not in verb_writers():
            continue
        if upto is not None and event["revision"] > upto:
            continue
        rec = byid.get(event["widget"])
        if rec is None:
            continue
        verb = (event["widget"], event["kind"], event["action"])
        if verb not in definitions:
            spec = event_spec(registry.get(rec["tag"], {}), event)
            definitions[verb] = (
                None
                if spec is None
                else (
                    spec,
                    state_definition(
                        rec["tag"],
                        registry[rec["tag"]],
                        spec,
                        attrs=rec["attrs"],
                        registry=registry,
                    ),
                )
            )
        definition = definitions[verb]
        if definition is None:
            continue
        spec, current = definition
        recorded = event["meaning"].get("state")
        if not same_state_operation(recorded, current):
            continue
        # Admission already checked this payload. Only a changed domain needs
        # the validator again; it may broaden without losing the old operation.
        if not same_state_definition(
            recorded.get("detail"), current["detail"]
        ) and schema_error(current["detail"], event["detail"]):
            continue
        coordinate = event_coordinate(event)
        entry = (event, spec)
        classified[event["id"]] = (coordinate, entry)
        if event["kind"] == "action":
            specs[event["id"]] = spec
            in_force.admit(event)
        elif settled_at := settled.get(event["id"]):
            settlement_versions[coordinate] = max(
                settlement_versions.get(coordinate, 0), settled_at
            )
        else:
            reports.setdefault(coordinate, []).append(entry)

    actions = {
        coordinate: (winner, specs[winner["id"]])
        for coordinate, winner in in_force.winners().items()
    }
    desired = {coordinate: entries[-1] for coordinate, entries in reports.items()}
    desired.update(actions)
    # Only a page move records its neighbours, since a message's markup never changes
    # once logged, and only one made on an earlier revision than this document can
    # find its unit authored otherwise.
    moves = [
        (event, spec)
        for _coordinate, (event, spec) in classified.values()
        if "neighbours" in event["meaning"]
        and (upto is None or event["revision"] < upto)
    ]
    absorbed = frozenset()
    if moves:
        orders = AuthoredOrders(byid, registry)
        # (widget, position verb) → unit → the seq of the move in force on it.
        moved = {}
        for (owner, unit, verb), (event, spec) in actions.items():
            if (spec.get("record") or {}).get("kind") == "position":
                moved.setdefault((owner, verb), {})[unit] = event["seq"]
        absorbed = frozenset(
            event["id"]
            for event, spec in moves
            if move_absorbed(
                event, spec, orders, moved.get((event["widget"], event["action"]), {})
            )
        )
    return StateProjection(
        actions,
        reports,
        desired,
        settlement_versions,
        classified,
        in_force.standing(),
        absorbed,
    )


def thread_markup_reading(events: list, registry: dict) -> ThreadMarkupReading:
    """Project every message fragment through one shared reading."""
    structure = thread_structure(events)
    by_name = thread_names(events)
    spk = {}
    for fragment in structure.fragments.values():
        spk.update(SourceReading(fragment, registry).spoken)
    by_widget = thread_widgets(structure, by_name)
    return ThreadMarkupReading(
        structure,
        spk,
        by_name,
        by_widget,
        state_projection(events, structure.by_id, spk, registry, None),
    )


def projected_action_holders(
    projection: StateProjection, byid: dict, registry: dict
) -> dict[str, dict]:
    """Unit id → its enclosing vocabulary widget after position records in force
    no later revision has absorbed; an absorbed move leaves its unit where the
    markup has it. Only units `byid` holds are read."""
    holders = {}
    for unit, unit_rec in byid.items():
        for event, spec in projection.desired_by_unit.get(unit, ()):
            record = spec.get("record") or {}
            if record.get("kind") != "position" or event["id"] in projection.absorbed:
                continue
            target = byid.get(event["detail"]["value"])
            if target:
                holder = target if target["tag"] in registry else target.get("holder")
                permitted = (registry.get(unit_rec["tag"]) or {}).get("owners", [])
                if holder and holder["tag"] in permitted:
                    holders[unit] = holder
    return holders


def recorded_owner(
    unit: str, record: dict, byid: dict, registry: dict, *, holders: dict | None = None
):
    """The nearest ancestor recording this physical member-state slot.

    Attribute sets own one attribute; positions own one place. Other attributes
    and record kinds coexist, including scalar state on a member or container.
    A member's own records never claim its membership from its parent. Optional
    holder overrides read current membership after position records in force.
    """
    holders = holders or {}
    node = byid.get(unit)
    while node is not None:
        node = holders.get(node["attrs"].get("id"), node.get("holder"))
        if node is None:
            break
        entry = registry.get(node["tag"], {})
        if any(
            (spec.get("record") or {}).get("kind") == record["kind"]
            and (spec.get("record") or {}).get("attr") == record.get("attr")
            for _, spec in state_specs(entry)
        ):
            return node["attrs"].get("id")
    return None


def container_owner(
    container: str, byid: dict, registry: dict, *, holders: dict | None = None
):
    """The widget whose position record places units in `container`: the nearest
    element at or above it that records positions, which is the container itself
    where a widget orders its own members. Each unit the container holds has the
    same owner (`recorded_owner`), and the browser reads containers by the same rule
    (`records/projection/authored.js`, `initialState`)."""
    node = byid.get(container)
    if node is not None and any(
        spec["record"]["kind"] == "position"
        for _, spec in state_specs(registry.get(node["tag"], {}))
        if spec.get("record")
    ):
        return container
    return recorded_owner(
        container, {"kind": "position"}, byid, registry, holders=holders
    )


def attribute_marks(byid: dict, spk: dict, registry: dict) -> dict[str, dict]:
    """What one version's markup shows for every attribute record at once: attribute
    → owner id → the ids inside the owner that carry the attribute and whose nearest
    ancestor recording it (`recorded_owner`) is that owner, sorted.

    Read once per document by whoever asks `markup_value` about many units, so each
    question reads its own owner's marks rather than every element of the page."""
    declared = {
        attr
        for tag, entry in registry.items()
        if not tag.startswith("$")
        for _verb, spec in state_specs(entry)
        if (record := spec.get("record") or {}).get("kind") == "attribute"
        and (attr := record.get("attr")) is not None
    }
    marks: dict[str, dict[str, list[str]]] = {}
    for oid, orec in byid.items():
        for attr in declared.intersection(orec["attrs"]):
            owner = recorded_owner(
                oid, {"kind": "attribute", "attr": attr}, byid, registry
            )
            if owner is not None and owner in spk.get(oid, EMPTY).within[:-1]:
                marks.setdefault(attr, {}).setdefault(owner, []).append(oid)
    for owners in marks.values():
        for ids in owners.values():
            ids.sort()
    return marks


def markup_value(unit: str, spec: dict, byid: dict, marks: dict):
    """What one version's markup shows for a unit's declared record form: every
    element inside it carrying the attribute, the unit's own attribute's value, or
    its body's words — the empty list where the markup shows no pick. A unit's
    place is read against the whole fold instead (`recorded_state`). `marks` is the
    same version's `attribute_marks`.

    An attribute record is a set, never one element: a group taking several
    picks marks several options, and one shape for both is what lets the fold
    compare like with like whatever the group allows."""
    record = spec.get("record")
    if not record:
        return NO_RECORD
    if record["kind"] == "position":
        raise ValueError("a position is read against the whole fold: recorded_state")
    if record["kind"] == "attribute":
        return list(marks.get(record["attr"], {}).get(unit, ()))
    if record["kind"] == "value":
        rec = byid.get(unit)
        return rec["attrs"].get(record["attr"]) if rec else None
    rec = byid.get(unit)
    return rec["body"] if rec else ""  # "body"


class AuthoredOrders:
    """Where one version's markup puts every position owner's units, read in one
    pass over the document, so a reading that asks about many owners, such as a page
    of boards, reads the page once rather than once per owner.

    A container belongs to the widget `container_owner` names. Every caller reads
    the lists `of` returns and none changes them."""

    def __init__(self, byid: dict, registry: dict):
        within = {
            record["within"]
            for tag, entry in registry.items()
            if not tag.startswith("$")
            for _verb, spec in state_specs(entry)
            if (record := spec.get("record") or {}).get("kind") == "position"
        }
        containers = {}
        for cid, rec in byid.items():
            if rec["tag"] in within and (owner := container_owner(cid, byid, registry)):
                containers[cid] = (rec, owner)
        self._orders: dict[tuple[str, str], dict[str, list[str]]] = {}
        for cid, (rec, owner) in containers.items():
            self._orders.setdefault((owner, rec["tag"]), {})[cid] = []
        for uid, rec in byid.items():
            holder = rec["holder"]
            held = containers.get(holder["attrs"].get("id")) if holder else None
            if held is not None and held[0] is holder:
                self._orders[held[1], holder["tag"]][holder["attrs"]["id"]].append(uid)

    @classmethod
    def read(cls, reading: SourceReading) -> "AuthoredOrders":
        """The orders one document states under its own vocabulary. A revision's
        markup is read with the registry it was captured with, since a later one
        can declare positions on a tag that revision only used as a wrapper. The
        reading keeps them (`SourceReading.kept`), so a move made on an earlier
        revision doesn't parse that revision again on every read."""
        return reading.kept(
            "orders", lambda: cls(reading.document.by_id, reading.registry)
        )

    def of(self, owner: str, record: dict) -> dict[str, list[str]]:
        """Container id → the ids of its units in markup order, for each
        `record["within"]` container `owner` records positions in."""
        return self._orders.get((owner, record["within"]), {})


def move_absorbed(
    event: dict, spec: dict, orders: AuthoredOrders, moved: dict[str, int]
) -> bool:
    """Whether this document, whose `AuthoredOrders` are `orders`, places a move's
    unit beside the neighbours it had once the move put it in its container
    (`meaning.neighbours`, the units right before and after it, None at an end). Its
    markup then places the unit.

    Units a later move in force placed (`moved`, unit → the seq of its move in force)
    count for nothing: the markup's units are read past them, and a neighbour a later
    move took elsewhere constrains nothing, so a version that writes in a later move
    beside or onto the unit still writes this one. A neighbour the document no longer
    authors in the container constrains nothing either."""
    unit, container = event["meaning"]["unit"], event["detail"]["value"]
    column = orders.of(event["widget"], spec["record"]).get(container, [])
    if unit not in column:
        return False

    def counts(other: str) -> bool:
        return moved.get(other, 0) <= event["seq"]

    shown = [other for other in column if other == unit or counts(other)]
    at = shown.index(unit)
    beside = (
        shown[at - 1] if at else None,
        shown[at + 1] if at + 1 < len(shown) else None,
    )
    return all(
        neighbour == seen
        for neighbour, seen in zip(event["meaning"]["neighbours"], beside, strict=True)
        if neighbour is None or (neighbour in column and counts(neighbour))
    )


def _fold(
    owner: str,
    verb: str,
    record: dict,
    orders: AuthoredOrders,
    projection: StateProjection,
) -> tuple[dict[str, str], dict[str, str]]:
    """Each unit's container and rank once `projection`'s moves are folded onto the
    markup whose `AuthoredOrders` are `orders` (`folded_positions`)."""
    order = orders.of(owner, record)
    ranks = {
        unit: authored_rank(index)
        for units in order.values()
        for index, unit in enumerate(units)
    }
    where = {unit: container for container, units in order.items() for unit in units}
    moves = sorted(
        (
            (unit, entry)
            for (_owner, unit, action), entry in projection.desired_by_owner.get(
                owner, ()
            )
            if action == verb
        ),
        key=lambda item: item[1][0]["seq"],
    )
    for unit, (event, _spec) in moves:
        destination = event["detail"]["value"]
        if (
            destination not in order
            or unit not in ranks
            or event["id"] in projection.absorbed
        ):
            continue
        where[unit] = destination
        ranks[unit] = event["detail"]["rank"]
    return where, ranks


def _listed(where: dict, ranks: dict, containers) -> dict[str, list[str]]:
    """Each of `containers` → the units `where` puts in it, by rank, ties by id."""
    placed = {container: [] for container in containers}
    for unit, container in where.items():
        if container in placed:
            placed[container].append(unit)
    return {
        container: sorted(units, key=lambda unit: (ranks[unit], unit))
        for container, units in placed.items()
    }


def folded_positions(
    owner: str,
    verb: str,
    record: dict,
    orders: AuthoredOrders,
    projection: StateProjection,
) -> dict[str, list[str]]:
    """Container id → its units in the order the fold leaves on the markup whose
    `AuthoredOrders` are `orders`, which `projection` folds.

    Authored units rank by authored index; each move in force this markup has not
    absorbed (`StateProjection.absorbed`) puts its unit in its container at the rank
    it names, and a container lists its units by rank, ties by id. `state/projection/model.js`'s
    `foldWidgetStates` is the browser's reading of the same rule."""
    where, ranks = _fold(owner, verb, record, orders, projection)
    return _listed(where, ranks, orders.of(owner, record))


def drop_neighbours(
    event: dict, record: dict, orders: AuthoredOrders, projection: StateProjection
) -> list[str | None]:
    """The units right before and after a move's unit once the move puts it in its
    container, in the fold of the markup whose `AuthoredOrders` are `orders`, None at
    an end: what `move_absorbed` holds a later version to."""
    where, ranks = _fold(event["widget"], event["action"], record, orders, projection)
    unit, container = event["detail"]["unit"], event["detail"]["value"]
    where[unit], ranks[unit] = container, event["detail"]["rank"]
    column = _listed(where, ranks, [container])[container]
    at = column.index(unit)
    return [
        column[at - 1] if at else None,
        column[at + 1] if at + 1 < len(column) else None,
    ]


class Placement(NamedTuple):
    """Where one unit stands: its container, and the nearest unit both documents
    list before it there, None where no shared unit precedes it."""

    container: str | None
    after: str | None


def _placements(order: dict, shared: set) -> dict[str, Placement]:
    """Each unit of an order → its `Placement` there."""
    placements = {}
    for container, units in order.items():
        after = None
        for unit in units:
            placements.setdefault(unit, Placement(container, after))
            if unit in shared:
                after = unit
    return placements


def recorded_state(
    coordinate: tuple,
    event: dict,
    spec: dict,
    markup: tuple,
    projection: StateProjection,
    placements: dict,
):
    """What one version's markup shows at a coordinate in force, beside the state
    the fold leaves there: a pair the caller compares, or NO_RECORD for a verb with
    no record form. `markup` is a document's `(byid, attribute_marks,
    AuthoredOrders)`, and the fold is `projection` read on that document.

    Most record forms are the event's own detail. A position is a `Placement`,
    read on both sides from the whole fold: the unit's container and the nearest
    unit both documents list before it, which is the gap the user dropped it into.
    A version may add or drop cards around it, or rearrange cards away from it, and
    still say the same. `placements` caches each owner's placements on both sides
    across the calls one reading makes."""
    widget, unit, verb = coordinate
    record = spec.get("record")
    if not record:
        return NO_RECORD
    byid, marks, orders = markup
    if record["kind"] != "position":
        return markup_value(unit, spec, byid, marks), folded_value(event, spec)
    if (widget, verb) not in placements:
        shown = orders.of(widget, record)
        left = folded_positions(widget, verb, record, orders, projection)
        shared = {i for units in shown.values() for i in units} & {
            i for units in left.values() for i in units
        }
        placements[widget, verb] = (
            _placements(shown, shared),
            _placements(left, shared),
        )
    shown, left = placements[widget, verb]
    nowhere = Placement(None, None)
    return shown.get(unit, nowhere), left.get(unit, nowhere)


def folded_value(e: dict, spec: dict):
    """The exact state left in detail.value, sorted only for unordered id sets.

    Body source includes Markdown syntax and meaningful whitespace. Visible passage
    words are a separate reading and never determine semantic equality.
    """
    record = spec.get("record")
    if not record:
        return NO_RECORD
    value = e["detail"]["value"]
    if record["kind"] == "attribute":
        return sorted(value)
    return value


def obligation_value(
    owner, verb, spec, byid, marks, orders, projection, *, answered=False
):
    """Read an obligation's typed value and presence from the canonical state fold.
    `marks` and `orders` are the document's `attribute_marks` and `AuthoredOrders`.

    Widget units use their declared record or custom action detail. Member units
    form one mapping; positions retain every container, including empty ones.
    Empty authored values need completion to count as an answer; a value
    action in force counts even while completion is outstanding. Null never holds a value.
    """
    record = spec.get("record")
    actions = {
        coordinate: held
        for coordinate, held in projection.actions_by_owner.get(owner, {}).items()
        if coordinate[2] == verb
    }
    if spec["unit"] == "widget":
        held = actions.get((owner, owner, verb))
        value = (
            (folded_value(*held) if record else held[0]["detail"])
            if held is not None
            else markup_value(owner, spec, byid, marks)
        )
    elif (record or {}).get("kind") == "position":
        value = folded_positions(owner, verb, record, orders, projection)
    else:
        value = {
            coordinate[1]: folded_value(*held) if record else held[0]["detail"]
            for coordinate, held in sorted(actions.items())
        }
    present = (
        value is not NO_RECORD
        and value is not None
        and (value not in ("", [], {}) or answered or bool(actions))
    )
    return (value if value is not NO_RECORD else None), present


def page_reading(
    reading: SourceReading,
    events: list,
    revision: int,
) -> PageReading:
    """Read one page's markup and log window through one construction.

    Document inspection and the passage readings used by `leaf thread create` and
    `page check` share declarations, floors, and the log window. The document's
    own reading (`SourceReading`) travels with the projection for callers that need
    its authored construction; a stored revision's is held across reads, so only
    the fold over the log is taken here. It reads no other revision: what the log's
    events need of the versions they were made on, they carry."""
    return PageReading(
        reading,
        revision,
        events,
        state_projection(
            events,
            reading.document.by_id,
            reading.spoken,
            reading.registry,
            revision,
        ),
    )


def rewritten_bodies(actions: dict) -> dict:
    """id → (verb, text): the user's current rewrite of each element whose
    element declaration records a verb as the body (`verbs` record kind "body"), as
    replay leaves it. The action projection is read here for the one record kind
    whose state is words rather than markup, so the passage reading can hold
    those words where the authored body was."""
    return {
        unit: (e["action"], e["detail"]["value"])
        for (_widget, unit, _verb), (e, spec) in actions.items()
        if (spec.get("record") or {}).get("kind") == "body"
    }


def logged_words(projection: StateProjection, authored_ids: set) -> dict:
    """What the log in force changes in a page's words, as `page_passages` takes it:
    the outcome each decided suggestion stands under, each body the user rewrote,
    and the children their actions created beside the `authored_ids`."""
    return {
        "decided": retirement_outcomes(projection.actions),
        "rewrites": rewritten_bodies(projection.actions),
        "additions": generated_children(projection.desired, authored_ids),
    }


def generated_children(desired: dict, authored_ids: set) -> dict:
    """Owner id → the children that creating actions in force supply, in log order.

    Each created child is its action's fold unit, so it stands on a coordinate of its
    own: a later action of another verb leaves it in force, and only an undo or a
    retraction of that action takes it away. An authored element with the same id
    already supplies that construction and keeps its authored content.
    """
    children = {}
    for (widget, unit, _verb), (event, spec) in sorted(
        desired.items(), key=lambda item: item[1][0]["seq"]
    ):
        if (creates := spec.get("creates")) and unit not in authored_ids:
            children.setdefault(widget, []).append(
                {
                    "id": unit,
                    "tag": creates["child"],
                    "text": event["detail"][creates["words"]],
                    "event": event,
                }
            )
    return children


def record_members(
    record: dict,
    projection: StateProjection,
    byid: dict,
    registry: dict,
) -> dict[str, set]:
    """Owner id → the current members the attribute `record` lets it name,
    including created children, for every owner `byid` holds, read in one pass over
    the document and its owners' coordinates.

    Position records in force determine membership, so moving a member changes the
    container that can select it in the same authoritative reading.
    """
    holders = projected_action_holders(projection, byid, registry)
    members: dict[str, set] = {}
    for oid in byid:
        if owner := recorded_owner(oid, record, byid, registry, holders=holders):
            members.setdefault(owner, set()).add(oid)
    for owner in byid:
        created = {
            coordinate[1]
            for coordinate, (_event, spec) in projection.desired_by_owner.get(owner, ())
            if spec.get("creates") and coordinate[1] not in byid
        }
        if created:
            members.setdefault(owner, set()).update(created)
    return members


def retirement_outcomes(actions: dict) -> dict:
    """widget id → the outcome its deciding action in force names.

    The registry explicitly marks the deciding verb (`decides`), whose `outcome`
    values a member's `retired-when` and the verb's own `withdraws` name, so
    nothing here knows a widget or verb by name."""
    return {
        widget: e["detail"]["outcome"]
        for (widget, _unit, _verb), (e, spec) in actions.items()
        if decides(spec)
    }
