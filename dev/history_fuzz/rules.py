"""How a rule is held, for the driver and what it is made of."""

import json


class Fault(AssertionError):
    def __init__(self, rule, said):
        super().__init__(f"{rule}: {said}")
        self.rule = rule


def hold(condition, rule, said=""):
    if not condition:
        raise Fault(
            rule,
            said if isinstance(said, str) else json.dumps(said, default=str)[:3000],
        )


def note(faults, condition, rule, said=""):
    """As `hold`, where what follows stands without the rule, so the history goes on and
    fails at its end."""
    try:
        hold(condition, rule, said)
    except Fault as fault:
        faults.append(fault)


def by_id(items):
    """A list of records by their ids, or None where that isn't what it is."""
    ids = [i.get("id") if isinstance(i, dict) else None for i in items]
    return dict(zip(ids, items)) if ids and None not in ids and len({*ids}) == len(ids) else None


def differ(one, other, at=""):
    """Where two readings part, as `{path: [one, other]}`."""
    if isinstance(one, list) and isinstance(other, list) and one != other:
        named = by_id(one), by_id(other)
        if None not in named and [*named[0]] != [*named[1]]:
            only = [[i for i in a if i not in b] for a, b in (named, named[::-1])]
            found = {f"{at} (ids)": only if any(only) else ["in", "another order"]}
            for i in named[0].keys() & named[1].keys():
                found |= differ(named[0][i], named[1][i], f"{at}/{i}")
            return found
    if isinstance(one, dict) and isinstance(other, dict):
        pairs = {k: (one.get(k), other.get(k)) for k in [*one, *(other.keys() - one.keys())]}
    elif isinstance(one, list) and isinstance(other, list) and len(one) == len(other):
        pairs = dict(enumerate(zip(one, other)))
    else:
        return {} if one == other else {at or "/": [one, other]}
    return {
        path: said
        for key, (a, b) in pairs.items()
        for path, said in differ(a, b, f"{at}/{key}").items()
    }
