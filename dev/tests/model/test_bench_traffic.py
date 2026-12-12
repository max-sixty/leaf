"""`leaf-dev bench` tells an input's requests from the page's own."""

from leaf_dev.commands._bench.traffic import Traffic


def sent(traffic, request_id, url, wall_time, *, body=None):
    """Record a request the runtime sent through its HTTP transport at `wall_time`."""
    traffic.started(
        {
            "requestId": request_id,
            "wallTime": wall_time,
            "timestamp": wall_time,
            "request": {"url": url, **({"postData": body} if body else {})},
            "initiator": {
                "type": "script",
                "stack": {
                    "callFrames": [
                        {
                            "functionName": "",
                            "url": "http://127.0.0.1:1/runtime/transport/http.js",
                            "lineNumber": 22,
                            "columnNumber": 4,
                        }
                    ]
                },
            },
        }
    )


def test_an_input_s_post_through_the_shared_transport_counts_as_caused():
    page = "http://127.0.0.1:1/page/"
    traffic = Traffic()
    traffic.alone_spans.append((0, 1000))
    sent(traffic, "alone", page + "api/news?since=1", 0.5)
    sent(traffic, "poll", page + "api/news?since=2", 1.5)
    sent(traffic, "post", page + "api/event", 1.6, body='{"attempt": "a"}')
    sent(traffic, "sample", page + "api/samples/s1/", 1.7)
    window: dict = {"opened": 1000, "closed": 2000}

    traffic.split([window])

    caused = [entry["url"] for entry in window["entries"] if not entry["own"]]
    assert caused == [page + "api/event", page + "api/samples/s1/"], window["entries"]
    assert window["own_requests"] == 1
