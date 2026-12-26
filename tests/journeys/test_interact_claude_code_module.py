"""Tests scheduled by the measured cost of their boundary."""

import json

from interact_support import STATED_TIMEOUT, wait_for
from leaf_support import claim_page, page_state, run_leaf, start_server
from process.test_interact_claude_code_module import ClaudeCode, band_lines


def test_the_band_follows_the_pages_the_session_holds(
    page_dir, monkeypatch, spawn, sessionless
):
    """Above the prompt, in the terminal and the desktop app alike, each page the
    session holds is a link with the marks its floating panel makes that aren't zero:
    what waits on the user, with the name of the first of it, then the threads
    holding words the user hasn't read; an open thread alone makes no mark. The band
    redraws as the listing changes, and empties once the session holds no page."""
    driven = ClaudeCode(spawn, "cc-s1", {})
    try:
        monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", driven.session)
        monkeypatch.setenv("CLAUDE_PID", str(driven.pid))
        started = start_server(page_dir)
        driven.emit("prompt.submit", {"text": "hi"})
        driven.emit("session.start", {"cwd": str(page_dir), "isInteractive": True})

        def band(expected):
            return wait_for(
                lambda: {
                    surface: band_lines(drawn, surface)
                    for surface, drawn in driven.bands.get(
                        timeout=STATED_TIMEOUT
                    ).items()
                },
                lambda lines: lines == {"terminal": expected, "desktop": expected},
                failure=f"the band never showed {expected}",
            )

        url = started["url"]
        title = page_state(page_dir)["title"]
        band([(f"Leaf {title}", url)])
        # A /clear ends the session, and a /resume back to it starts none. The next prompt
        # takes its pages back, and the turn it opens follows them again.
        driven.emit("session.end", {"reason": "clear", "sessionId": driven.session})
        band([])
        driven.emit("prompt.submit", {"text": "Carry on."})
        driven.emit("turn.start", {"text": "", "turnId": "t"})
        band([(f"Leaf {title}", url)])
        created = json.loads(
            run_leaf(
                "thread",
                "create",
                page_dir,
                "--title",
                "Why it polls",
                "--text",
                "Because.",
            ).stdout
        )
        band([(f"Leaf {title} · 1 unread", url)])
        run_leaf(
            "thread",
            "reply",
            page_dir,
            created["id"],
            "--text",
            "Can you try it?",
            "--question",
        )
        band([(f"Leaf {title} · Questions 1: Why it polls · 1 unread", url)])
        # Another session takes the page, so this one holds none.
        monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "cc-s2")
        claim_page(page_dir)
        band([])
    finally:
        driven.quit()
