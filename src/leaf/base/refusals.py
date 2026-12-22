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

import traceback
from collections.abc import Generator
from contextlib import contextmanager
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
    """A page this Leaf can't read, as an update that changed how an event is logged
    leaves one an earlier Leaf wrote: a log line of a shape this Leaf doesn't
    expect, which fails the reading (`reading_page`), or what renewal finds
    (`vendoring._refuse_unreadable`). A reader of all the session's
    pages skips this one, so the hooks, the watch and the pages follower keep
    running for the others, and the prompt hook names it to the agent.

    The agent makes the page again in the same place because a tab knows its page by
    directory and port (`http_assets.page_scope`), so one left open reloads onto the new
    page and links to it still open. Moving the directory is enough to end the server,
    which finds no `service.json` there (`server_lifetime.service_ended`)."""

    def __init__(self, reason: str, page_dir: Path | None = None):
        page = str(page_dir) if page_dir is not None else "<page>"
        super().__init__(
            f"Leaf can't read the page: {reason}. "
            f"`leaf page events {page}` still prints its log. "
            "If an earlier Leaf wrote the page, make it again at the address the user "
            f"has, restating what its log leaves open. Move {page} to an unused name, "
            f"which ends its server. Write the page at {page}, with the old "
            "`drafts@*.json` copied in, since it holds words the user hasn't sent. Then "
            f"run `leaf server start {page} --port PORT`, with the port in the old "
            "`service@*.json`."
        )


@contextmanager
def reading_page(page_dir: Path | None = None) -> Generator[None]:
    """Refuse the page a reader of all the session's pages reads in this block as
    unreadable (`PageUnreadable`) where the reading fails, whichever of its readings
    fails. A refusal, or a page whose files went while it was read, passes as it
    came."""
    try:
        yield
    except (Refused, FileNotFoundError):
        raise
    except Exception as error:
        frames = traceback.extract_tb(error.__traceback__)
        at = (
            f" ({Path(frames[-1].filename).name}:{frames[-1].lineno})" if frames else ""
        )
        raise PageUnreadable(
            f"{type(error).__name__}: {error}{at}", page_dir
        ) from error
