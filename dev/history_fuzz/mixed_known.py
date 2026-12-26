"""What the player passes by: finds that are known, or settled as they stand. Each is
counted in the table as `KNOWN`, so one that comes up too often is seen."""

def stop(h, wrong, rule, *what):
    """Stop the history on what is wrong, unless it is known."""
    if not wrong:
        return
    why = excused(h, rule, what)
    if why:
        h.count_as("KNOWN " + why)
        return
    from mixed_play import Stop

    raise Stop(rule, *what)


def excused(h, rule, what):
    return None


def lost(h, word, entry):
    """Why a word that stands nowhere is no fault, if it isn't."""
    return None
