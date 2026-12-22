"""What a browser gets from the page's real server once a save can't be stored: a page
file whose name differs from the reference only by case (macOS), and an unwritable
`revisions/`. A tab already open asks `/api/state`; a new tab or a reload asks `/`."""

import http.cookiejar
import json
import sys
import urllib.error
import urllib.request

from common import fresh, html

from leaf.pages.hosting import TemporaryPageServer
from leaf.records.revisioning import activate_source

SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"></svg>'


def ask(opener, url, data=None, headers=None):
    request = urllib.request.Request(
        url, data=data, headers={"Accept": "text/html", **(headers or {})}
    )
    try:
        with opener.open(request, timeout=60) as answer:
            return answer.status, answer.read().decode()
    except urllib.error.HTTPError as error:
        return error.code, error.read().decode()


for label in ("case differs", "unwritable store"):
    page = fresh("http-" + label.replace(" ", "-"))
    (page / "index.html").write_text(html("<p id='p'>Good words.</p>"))
    assert not activate_source(page).error
    server = TemporaryPageServer(page, token="probe").start()
    opener = urllib.request.build_opener(
        urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
    )
    status, body = ask(opener, f"{server.origin}/?t=probe")
    layer = json.loads(ask(opener, f"{server.origin}/api/state")[1])["layer"][
        "identity"
    ]
    print(
        f"{label} | before: document {status}, holds the words {'Good words' in body}"
    )
    if label == "case differs":
        (page / "page").mkdir(exist_ok=True)
        (page / "page/Logo.svg").write_text(SVG)
        (page / "index.html").write_text(
            html("<p id='p'>Good words.</p><img src='/page/logo.svg' alt='Mark'>")
        )
    else:
        (page / "index.html").write_text(html("<p id='p'>Better words.</p>"))
        (page / "revisions").chmod(0o555)
    try:
        for name, path in (("state", "/api/state"), ("reload", "/")):
            status, body = ask(opener, server.origin + path)
            print(
                f"{label} | {name}: {status}",
                body[:170].replace(str(page), "PAGE").replace("\n", " "),
            )
        comment = json.dumps(
            {
                "kind": "comment",
                "revision": 1,
                "text": "Hello?",
                "attempt": "probe-attempt-000001",
            }
        ).encode()
        status, body = ask(
            opener,
            server.origin + "/api/event",
            comment,
            {"Content-Type": "application/json", "Leaf-Layer": layer},
        )
        print(
            f"{label} | comment: {status}",
            body[:170].replace(str(page), "PAGE").replace("\n", " "),
        )
        kept = "Hello?" in (page / "events.jsonl").read_text()
        print(f"{label} | the comment is in the log: {kept}")
    finally:
        (page / "revisions").chmod(0o755)
        server.close()
sys.exit(0)
