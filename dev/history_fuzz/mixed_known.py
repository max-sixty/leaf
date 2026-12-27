"""What the player passes by: finds that are known, or settled as they stand. Each is
counted in the table as `KNOWN`, so one that comes up too often is seen."""

import re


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


# A message as far as someone had typed it: "r3.ally w".
SO_FAR = re.compile(r"(.*(\s|w\d+))?r\d+(\.(a(l(ly?( w?\d*)?)?)?)?)?", re.DOTALL)


CLOSED = "the browser ended with no signal, and the page opened again"
SLEPT = "a device wakes to another's answer and a version at once"


def excused(h, rule, what):
    """Why something wrong is no fault, if it isn't."""
    if rule == "an answer lost" and what[0] == "fields" and what[3]["trouble"] == CLOSED:
        since = [e for e in h.events()[what[3]["since"] :] if e["kind"] == "undo" or e.get("widget") == "pg"]
        if any(e["kind"] == "undo" or what[1] not in e["detail"].get("values", {}) or e["detail"]["values"][what[1]] != what[3]["value"] for e in since):
            # As #12073 settled it, which would rather lose a mark than put back an old one.
            return "a form's marks that a closed tab kept, with a later change to the form"
    if rule in ("a message nobody wrote", "a message holds letters nobody typed there") and SO_FAR.fullmatch(what[0]["text"]):
        # Resolve sends what the box holds, which on a device away from the network is the
        # other's words as far as they had come.
        return "words half typed on one device, sent by Resolve on the other"
    if rule == "a message holds letters nobody typed there" and len(h.devices) > 1 and not re.sub(r"r\d+|w\d*|[aly.\s]", "", what[0]["text"]):
        return "words two devices typed in one box at once, joined"
    if rule == "a message sent twice" and len({e["text"] for e in what[3]}) > 1:
        return "one draft sent from both devices, one of which had an earlier copy of it"
    if rule == "a message sent and still in a box as unsent" and h.undos and len(h.devices) > 1:
        return "words an undo put back in the box, which another device sent or keeps sent"
    if rule == "a message sent and still in a box as unsent":
        beside = {x for text in what[3].values() for x in re.findall(r"\bw\d+", text) if f"ally {what[0]}" in text and x in h.typed}
        if any(h.typed[x]["device"] != what[1]["device"] and int(x[1:]) > int(what[0][1:]) for x in beside):
            return "a sent message in the draft that the other device had typed on in"
    if rule == "a message sent and still in a box as unsent" and what[1]["trouble"].startswith(f"the other device writes {what[1]['kind']}"):
        return "words of a box typed in on both devices at once, sent from one and left in the draft"
    if rule == "a message sent and still in a box as unsent" and len(h.devices) > 1 and any(f"presses resolve on {what[1]['thing']} " in line for line in h.log):
        # A save the server refused puts words back in the box. Resolve on that device then
        # sends them, while the other device's own words were joining them in the draft.
        return "refused words that Resolve sent, and that stay in the other device's draft"
    return None


def lost(h, word, entry):
    """Why a word that stands nowhere is no fault, if it isn't."""
    events = h.events()
    gone = {e["undoes"] for e in events if e["kind"] == "undo"}
    thread = entry["thing"].removeprefix("thread:")
    if "cut" in entry and thread in gone and not h.keeps:
        # Before #12140.
        return "a reply being typed as its thread's comment is taken back"
    on = next((x["on"] for x in h.threads() if x["id"] == thread and x["closed"]), None)
    if "cut" in entry and on and (on in h.source.gone or on not in h.source.there()):
        return "a reply to a resolved thread, as what its comment is on leaves the page"
    if entry.get("chosen against"):
        return "a file's words on a line that the other device then chose its own draft of"
    if entry.get("taken back") and entry["kind"] == "field":
        return "a form's field taken back by an undo"
    if entry.get("taken back"):
        return "a letter's save taken back before it was sent"
    if entry.get("unheard"):
        # A write that nothing answers or fails is kept only by the tab.
        return "words typed as the server hung, in a tab that was then dropped"
    undone = any(e["id"] in gone and f" {word}" in str(e.get("detail")) for e in events)
    later = any((int(w[1:]) > int(word[1:]) or x["device"] != entry["device"]) and x["kind"] == entry["kind"] for w, x in h.typed.items())
    if undone and entry["kind"] == "field":
        return "a form's field taken back by an undo"
    if undone and entry["kind"] == "letter" and later:
        return "an undone edit of the letter, with a later edit in its place"
    if entry["kind"] == "field" and any("Not sent" in said and word in said for said in h.notices):
        return "a form's words that a closed tab kept, with a later change to the form, and the page names them"
    if entry["kind"] == "letter" and later and any(f" {word}" in str(e.get("detail")) for e in events):
        # The agent has both, each saved as the whole letter.
        return "a letter saved after another save of it, which the later one stands over"
    if entry["kind"] == "field" and any(x["kind"] == "field" and x["name"] == entry["name"] and x["device"] != entry["device"] for x in h.typed.values()):
        return "a form's field typed in on both devices, where the later stands"
    return None


def cause(h, word, entry):
    """What met the words that were lost, in a few words, which names the fault."""
    device = next(d for d in h.devices if d.name == entry["device"])
    trouble = entry["trouble"]
    if entry["kind"] == "field" and h.form_asleep:
        return SLEPT
    if "cut" in entry:
        return f"{trouble} as {entry['moment'] == 'open' and 'the box had just opened' or 'they typed'}"
    refused = "Not sa", "Not se"
    if entry["state"] == "sent" and len(h.devices) > 1 and entry["kind"] in ("letter", "edit"):
        # Leaf refuses an edit written over a wording that is no longer the latest.
        return "its save was refused"
    if entry["state"] == "sent" and device.js("(at) => mx.said.some((x) => at.some((y) => x.startsWith(y)))", [*refused]):
        return "its save was refused"
    if entry["ending"] == "leave, undo" or entry.get("undone"):
        return "undo pressed outside the box"
    if entry["ending"] == "leave, keys":
        return f"keys pressed after leaving the box, in {entry['engine']}"
    return trouble if trouble != "none" and not trouble.startswith("none,") else entry["ending"]
