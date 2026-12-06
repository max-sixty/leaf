"""Wire serialization for one declared state projection."""

from leaf.log.events import restated_under
from leaf.log.projection import StateProjection, folded_value


def browser_projection(
    projection: StateProjection,
    *,
    scope: str,
    within: dict,
    floors: dict,
) -> dict:
    """Serialize one declared projection without making the wire its authority.

    The projection is served by widget, so a gesture on one widget changes that
    widget's slice alone, and the patch a tab is sent names it (`tail.py`). A slice
    holds the entries the projection classifies on the widget, in log order, and the
    ids of those in force: `actions`, the newest action at each of its coordinates,
    and `desired`, with the agent's reports over them. Each entry carries the event as
    the log holds it, and `value`, its record as it stands, which a version that
    rewrote a member of the set it records narrows (`events.InForce`): the value the
    browser folds."""
    widgets: dict[str, dict] = {}

    def held(event: dict) -> dict:
        return widgets.setdefault(
            event["widget"], {"entries": [], "actions": [], "desired": []}
        )

    for coordinate, (event, spec) in projection.classified.values():
        standing = projection.in_force.get(event["id"], event)
        held(event)["entries"].append(
            {
                "event": event,
                "coordinate": list(coordinate),
                "spec": spec,
                "value": folded_value(standing, spec) if spec.get("record") else None,
                "scope": scope,
                "restated": restated_under(event, floors, within)
                if event["kind"] == "action"
                else [],
                "absorbed": event["id"] in projection.absorbed,
                "stands": event["id"] in projection.in_force,
            }
        )
    for field in ("actions", "desired"):
        for event, _spec in getattr(projection, field).values():
            held(event)[field].append(event["id"])
    return {"widgets": widgets}
