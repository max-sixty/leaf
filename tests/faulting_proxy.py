"""A page's server with a fault in front of it, for a render check, whose own browser
no `page.route` in the test reaches."""

import http.client
from collections.abc import Callable
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

from interact_support import running_http_server


class ProxiedRequest(BaseHTTPRequestHandler):
    """One request on its way to the page's server."""

    upstream: str
    fault: Callable[["ProxiedRequest"], bool]

    def pass_on(self) -> None:
        """Answer with what the page's server says, as it says it."""
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else None
        connection = http.client.HTTPConnection(self.upstream)
        try:
            connection.request(self.command, self.path, body, dict(self.headers))
            answer = connection.getresponse()
            self.send_response_only(answer.status, answer.reason)
            for name, value in answer.getheaders():
                if name.lower() not in ("connection", "transfer-encoding"):
                    self.send_header(name, value)
            self.end_headers()
            while chunk := answer.read1():
                self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:
            connection.close()

    def do_GET(self) -> None:
        if not type(self).fault(self):
            self.pass_on()

    do_HEAD = do_POST = do_GET

    def log_message(self, format, *args) -> None:
        pass


@contextmanager
def faulting_proxy(url: str, fault: Callable[[ProxiedRequest], bool]):
    """Serve the page at `url` from another port while the block runs, and yield its
    address there. `fault` sees each request first, and returns whether it has dealt
    with it, by answering or dropping it; the page's server answers the others."""

    class Handler(ProxiedRequest):
        pass

    Handler.upstream = urlsplit(url).netloc
    Handler.fault = staticmethod(fault)
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    # The page's news stream stays open for as long as its server does.
    httpd.block_on_close = False
    with running_http_server(httpd):
        yield (
            urlsplit(url)
            ._replace(netloc=f"127.0.0.1:{httpd.server_address[1]}")
            .geturl()
        )
