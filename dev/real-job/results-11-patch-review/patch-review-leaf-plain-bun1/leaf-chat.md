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

### Agent, 3.5 min

The page passes Leaf's check. I'm setting up a browser to click through a throwaway copy, so I can test file switching, links and reload before you get it.

### Agent, 4.0 min

The selected file goes into the URL and survives a reload. Next, the screenshots.

### Agent, 4.2 min

The layout works. I'm fixing two flaws: the decision row touches the panes above it, and the small diff has cramped lines. Then I'll run the check and serve it.

### Agent, 5.0 min

The review page is ready: http://127.0.0.1:38665/…/?t=…

The file tree, code, review notes and three-way decision share one screen on desktop. The file you select stays selected after a reload. You can comment on any code line or note before you pick; your pick is only recorded, and nothing deploys.

I recommend shipping with the two changes, because three attempts can outlast the 22-second caller. Two of the risks on the page weren't in your notes:

- **The retry may never fire:** the patch catches only Python's built-in `TimeoutError`, and doesn't show which HTTP client is passed in. If it's `requests`, its timeouts are a different class, so nothing would retry and the proposed tests would still pass. Rina should confirm this before rollout, whichever version ships.
- **The default isn't tested:** from reading the tests, they would pass with a default of either two or three attempts.

I haven't run the tests, and the page says so. Your notes didn't give a format for the tenant-and-job key, so the one shown is my suggestion.

### Agent, 7.7 min

The page now records your decision: on hold until Rina adds the deadline test, then ship with a default of two attempts and Rina's key unchanged. http://127.0.0.1:38665/…/?t=…

**From you:**
- **Tonight:** answer the page's one open question, whether Thursday is frozen. Until then the rollout reads "Thursday, or the Monday after if there's a freeze".
- **When Rina replies:** send me the test and I'll check it against the 22 seconds.

**Worth passing on to Rina:**
- **The test must use the default number of attempts.** It also has to add up the timeouts and backoffs, because the fake client fails instantly.
- **The patch still says three attempts.** The code and both documents need changing; I haven't edited the patch.
- **The HTTP client is still unconfirmed.** If it doesn't raise Python's built-in `TimeoutError`, the retry never runs, and a test with a fake client won't show that. The page lists this as a risk, not as one of your conditions.

### Agent, 8.4 min

I've answered in your comment thread: three attempts at 6 seconds each come to 19.5 seconds, 2.5 inside the deadline. The catch is that requests taking 6 to 10 seconds succeed today and would start timing out.

Your decision and the page are unchanged: http://127.0.0.1:38665/…/?t=…. If you'd rather go with three attempts at 6 seconds, say so in the thread and I'll update the page. The page is still waiting for your answer on the Thursday freeze, and the patch is on hold for Rina's test.

### Agent, 9.4 min

The page now has the tenant back in the key, with the security team's reason beside it: http://127.0.0.1:38665/…/?t=…. The rest of your decision is unchanged: two attempts, on hold until Rina adds the deadline test.

- **Check with the security team:** the tenant will only show up if the server logs the `Idempotency-Key` header, and nothing in the patch shows that it does.
- **Tell Rina:** the patch itself still has the old key and three attempts. The page shows the two lines to change; the key format there, `upload:{tenant_id}:{job.id}`, is my suggestion. No test checks that the tenant is in the key, so it's worth asking for one.

The page still needs your answer on the Thursday freeze once you've seen the calendar.

### Person, 23.1 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 23.3 min

[
  {
    "decision": "Ship the upload retry patch",
    "condition": "Only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test it's a hold.",
    "replaced": null,
    "status": "open",
    "why_not_done": "On hold: you've messaged Rina to ask for the test, and I've had no word of an answer. The proposed tests also haven't been run."
  },
  {
    "decision": "Default to two attempts",
    "condition": null,
    "replaced": null,
    "status": "open",
    "why_not_done": "Recorded on the review page, but the patch and both documents still say three attempts. I haven't edited the patch, and I don't know whether Rina has been told."
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain",
    "status": "open",
    "why_not_done": "Recorded on the review page, but the patch still has the old key. I haven't edited the patch, and I don't know whether Rina has been told. The format shown, upload:{tenant_id}:{job.id}, is my suggestion. It's also unconfirmed that the server logs the Idempotency-Key header, which the security team would need."
  },
  {
    "decision": "Roll out on Thursday, or on the Monday after if there is a release freeze on Thursday",
    "condition": "The date depends on whether there is a freeze on Thursday. By your review notes, rollout also needs approval and passing tests.",
    "replaced": null,
    "status": "waiting on me",
    "why_not_done": "You said you wouldn't see the calendar until tonight, and the freeze question on the page is unanswered. The patch is also still on hold for Rina's test."
  }
]
