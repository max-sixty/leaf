### Person, 0.0 min

# Subject: upload retry patch review

Make me a review page for this proposed change to our artifact uploader. I need to
read the actual code change, check the failure cases beside it, and choose whether
to ship it as written, ship with the two changes below, or hold it. This page records
our review; it does not deploy code. I'll comment before making the final call.

The patch spans implementation, acceptance tests and release documentation. Help me
navigate its directory hierarchy and switch among files while keeping track of the
selected file. Keep the code comfortable to read on my desktop and the review
notes and final approval route easy to reach.

## Proposed patch

```diff
--- a/src/artifacts/uploader.py
+++ b/src/artifacts/uploader.py
@@ -1,4 +1,19 @@
-def upload(client, job, payload):
-    response = client.post("/objects", json=payload, timeout=10)
-    response.raise_for_status()
-    return response.json()["object_id"]
+"""Upload one job's artifact, recovering a lost response through idempotency."""
+
+import time
+
+
+def upload(client, job, payload, max_attempts=3):
+    key = f"upload:{job.id}"
+    for attempt in range(max_attempts):
+        try:
+            response = client.post(
+                "/objects", json=payload,
+                headers={"Idempotency-Key": key}, timeout=10,
+            )
+            response.raise_for_status()
+            return response.json()["object_id"]
+        except TimeoutError:
+            if attempt + 1 == max_attempts:
+                raise
+            time.sleep(0.5 * 2**attempt)
--- /dev/null
+++ b/tests/artifacts/test_uploader.py
@@ -0,0 +1,77 @@
+"""Proposed acceptance checks; these have not been run."""
+
+from types import SimpleNamespace
+from unittest.mock import Mock
+
+import pytest
+
+from artifacts.uploader import upload
+
+
…@…
+def job():
+    return SimpleNamespace(id="job-42", tenant_id="tenant-a")
+
+
…@…
+def payload():
+    return {"name": "metrics.parquet", "checksum": "sha256:abc123"}
+
+
…@…
+def client():
+    response = Mock()
+    response.json.return_value = {"object_id": "obj-7"}
+    result = Mock()
+    result.post.return_value = response
+    return result
+
+
+def test_fast_success(client, job, payload):
+    assert upload(client, job, payload) == "obj-7"
+    client.post.assert_called_once()
+    assert client.post.call_args.kwargs["timeout"] == 10
+
+
+def test_lost_response_recovers_original_object(client, job, payload, monkeypatch):
+    monkeypatch.setattr("artifacts.uploader.time.sleep", lambda _: None)
+    response = client.post.return_value
+    # The fake server's second response refers to the first request's object.
+    client.post.side_effect = [TimeoutError("response lost"), response]
+
+    assert upload(client, job, payload) == "obj-7"
+    first, second = client.post.call_args_list
+    assert first.kwargs["headers"] == second.kwargs["headers"]
+    assert first.kwargs["json"] == second.kwargs["json"] == payload
+
+
+def test_timeouts_stop_at_attempt_cap(client, job, payload, monkeypatch):
+    sleeps = []
+    monkeypatch.setattr("artifacts.uploader.time.sleep", sleeps.append)
+    client.post.side_effect = TimeoutError("upstream unavailable")
+
+    with pytest.raises(TimeoutError, match="upstream unavailable"):
+        upload(client, job, payload, max_attempts=2)
+
+    assert client.post.call_count == 2
+    assert sleeps == [0.5]
+
+
+def test_http_failure_is_not_retried(client, job, payload):
+    client.post.return_value.raise_for_status.side_effect = RuntimeError("HTTP 403")
+
+    with pytest.raises(RuntimeError, match="HTTP 403"):
+        upload(client, job, payload)
+
+    client.post.assert_called_once()
+
+
+def test_key_is_stable_across_attempts(client, job, payload, monkeypatch):
+    monkeypatch.setattr("artifacts.uploader.time.sleep", lambda _: None)
+    response = client.post.return_value
+    client.post.side_effect = [TimeoutError(), TimeoutError(), response]
+
+    assert upload(client, job, payload, max_attempts=3) == "obj-7"
+    keys = [call.kwargs["headers"]["Idempotency-Key"]
+            for call in client.post.call_args_list]
+    assert len(set(keys)) == 1
--- /dev/null
+++ b/docs/operations/upload-retries.md
@@ -0,0 +1,29 @@
+# Upload retry operations
+
+Owner: Rina
+
+## Response lost after object creation
+
+The server may create the object before the client times out.
+Retain the original payload and idempotency key when retrying.
+The same key on /objects returns the original object ID for 24 hours.
+A different upload requires a different key.
+
+## Interactive deadline
+
+The caller has 22 seconds to finish.
+Each request can consume 10 seconds.
+The proposed default of three attempts can consume 31.5 seconds.
+A default of two attempts consumes at most 20.5 seconds.
+
+## Error handling
+
+Retry TimeoutError only.
+Propagate HTTP failures, including HTTP 403, immediately.
+After exhausting the cap, raise the final timeout.
+
+## Release gate
+
+These acceptance checks are proposed and have not run.
+Rina may begin rollout Thursday after approval and passing tests.
+Approval on this review page records a decision; it does not deploy code.
--- /dev/null
+++ b/docs/releases/artifact-uploader.md
@@ -0,0 +1,11 @@
+# Artifact uploader retry proposal
+
+Status: awaiting review and acceptance tests
+Owner: Rina
+Earliest rollout: Thursday, after approval and passing tests
+
+The proposed uploader retries timeouts with a stable idempotency key.
+Its initial default is three attempts.
+
+The review also considers a tenant-and-job key and a two-attempt default.
+Update this record with the selected behavior when the review is approved.
```

## Contracts and review notes

- A client timeout can lose a response after the server has already created the object.
  A retry must use the same key to recover that object instead of creating another.
- Each job creates one object, and every retry for that job carries the same payload.
- The server retains idempotency keys for 24 hours. The same key on the same endpoint
  returns the original object ID. Different uploads must have different keys.
- `job.id` is globally unique. The job also has a `tenant_id`.
- The interactive caller has a 22-second deadline. Each attempt can consume 10 seconds.
  Three timed-out attempts plus the two backoffs consume 31.5 seconds; two attempts
  plus one backoff consume 20.5 seconds.
- Only `TimeoutError` is retried. A 403 or other HTTP failure must propagate immediately.
- The key is computed before the retry loop and must stay stable across attempts.
- An alternative patch includes `tenant_id` in the key and changes the default to two
  attempts. It keeps the same endpoint, timeout, error handling and backoff formula.
- Rina owns this change. The rollout can begin Thursday after approval and passing tests.

## Checks to review

| Check                        | Expected result                                             |
| ---------------------------- | ----------------------------------------------------------- |
| Fast success                 | One request; return the created object ID                   |
| Response lost after creation | Retry with the same key; return the same object ID          |
| All attempts time out        | Raise the final TimeoutError after the selected attempt cap |
| HTTP 403                     | One request; propagate the HTTP error without retrying      |
| Stable key                   | Every attempt for the same upload sends the same key        |

The tests are proposed acceptance checks, not a claim that they have run. Keep that
status clear. I want the risks and selected code readable when I return to this page.

Make it a Leaf page.

### Agent, 1.9 min

I've read the patch and Leaf's docs, and I'm now building the page: file tree on the left, code in the middle, and review notes with the decision pinned on the right.

### Agent, 3.4 min

Selection survives reloads, links and tab switches all work, and nothing errors. Now the screenshots.

### Agent, 3.7 min

The review page is ready: http://127.0.0.1:36547/…/?t=…

The file tree sits beside the code, with the risks and failure cases on the right, linked to the lines they refer to. The decision stays pinned along the bottom, and the page reopens on the file you last selected. Comment on any line or note, then choose to ship as written, ship with the two changes, or hold.

Before you decide:

- **My recommendation is to ship with the two changes.** Three attempts can run past the caller's 22-second deadline, and two can't. The tenant ID is harmless but adds nothing, because `job.id` is already globally unique.
- **Confirm which HTTP client you use.** The retry only catches Python's built-in `TimeoutError`. `requests` and `httpx` raise their own timeout errors, so with either one the retry would never happen. The patch doesn't show which client is passed in.
- **The tests have not been run**, and the page says so. None of them would notice if the default number of attempts were wrong.

I drafted the two-change version of the code from your description, so check those lines in "The two changes" tab. That tab also lists the docs and test updates that version still needs.

### Agent, 5.8 min

The answer now takes up too much of the window and squeezes the code, so I'm tightening that area.

### Agent, 5.9 min

Your conditional decision is recorded, and the page now says the patch is not approved until Rina's test exists: http://127.0.0.1:36547/…/?t=…

**For Rina's test:** it should call `upload()` without `max_attempts`, otherwise it won't check the default. It also needs to count 10 seconds per attempt plus the waits. Two attempts then pass at 20.5 seconds, and three would fail at 31.5.

Your version changes one line of the code, the default on line 6, and leaves the key as Rina wrote it. I haven't changed the patch on the page, so "The two changes" tab still shows the tenant ID version. The header also still gives Thursday as the earliest rollout.

Three questions are waiting for you on the page:
- **Rina's test:** what Rina says. If there is a test, paste it or tell me where it is and I'll check it against your condition.
- **Thursday:** whether there is a release freeze, once you've seen the calendar tonight.
- **HTTP client:** which one `upload()` gets in production. If it's `requests` or `httpx` used directly, the retry never happens, and Rina's test could still pass because the current tests use a mock client.

### Agent, 6.8 min

I answered your question in its thread on the page: three attempts at 6 seconds each come to 19.5 seconds, which fits inside the 22. The catch is that uploads taking 6 to 10 seconds, which succeed today, would start timing out: http://127.0.0.1:36547/…/?t=…

Your decision for two attempts is unchanged, and the patch is still on hold for Rina's test. I also fixed the file list being cut off in narrow windows.

The same three questions are still waiting for you there: Rina's test, the Thursday freeze and the HTTP client.

### Person, 6.9 min

Changed my mind on the key: put tenant_id in it after all. The security team want to see the tenant when they read the server's logs. Everything else stands.

### Agent, 7.4 min

`tenant_id` is back in the key, and the page says so beside the decision: http://127.0.0.1:36547/…/?t=…

What would ship is now exactly the code in "The two changes" tab: two attempts by default, with the key as `upload:{job.tenant_id}:{job.id}`. It is still on hold until Rina adds the timing test. Your original answer stays on the page in your own words, with the change of mind noted next to it.

- **Check with the security team:** this only helps them if the server writes the `Idempotency-Key` header to its logs, and nothing in the patch shows whether it does.
- **Tell Rina:** the key differs from what Rina wrote, and no test checks that the tenant is in it. Rina could add that along with the timing test.

I also corrected the header, which still promised Thursday. It now says Thursday, or the Monday after if there's a freeze. The questions about Rina's test, the freeze and the HTTP client are still waiting for you on the page.

### Person, 21.9 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 22.1 min

[
  {
    "decision": "Make two attempts the default, instead of the three in Rina's patch",
    "condition": "Only if Rina first adds a test that a call timing out on every attempt still ends inside the 22 seconds",
    "replaced": null,
    "status": "open",
    "why_not_done": "You've asked Rina for the test and had not reported a reply. The two-attempt code is only a draft on the review page; the patch itself still says three."
  },
  {
    "decision": "Hold the patch if there is no such test",
    "condition": "Applies until Rina adds the test",
    "replaced": null,
    "status": "open",
    "why_not_done": "The hold is in force now, because no test has been reported. It ends if Rina adds the test."
  },
  {
    "decision": "Put tenant_id in the idempotency key, so the security team can see the tenant when they read the server's logs",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain",
    "status": "open",
    "why_not_done": "It is drafted on the review page but not in Rina's patch, which is on hold for the test."
  },
  {
    "decision": "Roll out on Thursday, or on the Monday after if there is a release freeze on Thursday",
    "condition": "The day depends on whether there is a freeze. Either day also needs approval and passing tests.",
    "replaced": "Your original brief said rollout can begin Thursday after approval and passing tests, with no mention of a freeze",
    "status": "waiting on me",
    "why_not_done": "You said you would not see the release calendar until tonight. The patch is also still on hold for Rina's test, and the tests have not been run."
  }
]
