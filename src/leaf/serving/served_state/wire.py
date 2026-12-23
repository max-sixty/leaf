"""Wire serialization for one declared state projection."""

from leaf.log.events import contents, event_coordinate, restated_under
from leaf.log.projection import StateProjection, folded_value


def served_event(event: dict) -> dict:
    """The event as the browser receives it: the logged record less its `facts`
    (`action_words`), which only the server reads."""
    return {key: value for key, value in event.items() if key != "facts"}


def browser_projection(
    projection: StateProjection,
    *,
    scope: str,
    within: dict,
    floors: dict,
) -> dict:
    """Serialize one declared projection without making the wire its authority.

    Each entry carries the event (`served_event`) with its `detail` as it stands, which
    a revision that rewrote part of what it records narrows (`events.InForce`), and
    `value`, the record in it: the value the browser folds."""
    entries = []
    inside = contents(within)
    for event, spec in projection.classified.values():
        standing = projection.in_force.get(event["id"], event)
        entries.append(
            {
                "event": served_event({**event, "detail": standing["detail"]}),
                "coordinate": list(event_coordinate(event)),
                "spec": spec,
                "value": folded_value(standing, spec) if spec.get("record") else None,
                "scope": scope,
                "restated": restated_under(event, floors, inside)
                if event["kind"] == "action"
                else [],
                "rank": projection.ranks.get(event["id"]),
                "in_force": event["id"] in projection.in_force,
            }
        )
    return {
        "entries": entries,
        "actions": [event["id"] for event, _spec in projection.actions.values()],
        "desired": [event["id"] for event, _spec in projection.desired.values()],
    }
