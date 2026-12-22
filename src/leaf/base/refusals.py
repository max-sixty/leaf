"""The one way domain code turns a request down, and the reason it carries.

Code that refuses raises `Refused`, or a subclass a boundary dispatches on, such as
`EventRefused` or `StaleFileError`. Only a process or transport boundary turns one
into an outcome: `LeafGroup` and `__main__` print it and exit 1, the HTTP server
answers it with a status or records it as a fault, a detached child's `Handshake`
hands it to its parent, and a long-lived caller (the Codex adapter, the website)
carries on. So a refusal raised in a helper the server and a harness share cannot end
either process, and an exception that is not a refusal keeps its traceback.

A check that refuses on what it found raises `findings.Rejected`, whose `findings`
each carry a code and fields; any other refusal has none. A boundary that answers in
JSON writes `json()`, so a refused event posted to the server and a refused command
print the same shape.

Imports nothing from Leaf, so the lowest module can raise it.
"""

from pathlib import Path


class Refused(Exception):
    """A request this code turns down, with what to do about it.

    `str()` is the reason the agent or the command line reads. `user` is what a
    browser shows the person whose update it was: the reason itself, unless the gate
    worded it for them (`findings.Rejected`)."""

    findings: tuple | list = ()

    def __init__(self, reason: str):
        super().__init__(reason)
        self.user = reason

    def json(self) -> dict:
        """The refusal as a JSON reader takes it: its words, and the record of each
        finding it refused on (`findings.Finding.json`), less the words `error`
        already carries."""
        return {
            "error": str(self),
            "findings": [finding.json(text=False) for finding in self.findings],
        }


class PageUnreadable(Refused):
    """A page this Leaf can't read. Either one of its packages broke after `page init`
    (`damaged`), or its log holds what this Leaf doesn't expect, as an update that
    changed how an event is logged leaves a page an earlier Leaf wrote: a line of
    another shape, which fails the reading (`transaction.reading_page`), or of a type
    it doesn't know, which renewal finds (`vendoring._init_page`). A reader of all the
    session's pages skips this one, so the hooks, the watch and the pages follower keep
    running for the others, and the prompt hook names it to the agent. Its log keeps
    the user's input, which the next hook that can read the page hands over."""

    def __init__(self, reason: str, page_dir: Path, *, damaged: bool = False):
        repair = (
            "The next hook after the repair hands over what the user said there. "
            "Leaving the package out is no repair, since the page's versions so far "
            "were written with it."
            if damaged
            else "If an earlier Leaf wrote the events this one can't read, write the "
            "page into a new directory, restating what its log leaves open, hand over "
            f"that page's URL, and run `leaf page release {page_dir}` so the session "
            "stops holding it."
        )
        super().__init__(
            f"Leaf can't read the page: {reason}. "
            f"`leaf page events {page_dir}` still prints its log. {repair}"
        )
