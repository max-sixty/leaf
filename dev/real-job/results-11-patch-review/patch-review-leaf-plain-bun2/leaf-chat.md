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

### Agent, 2.3 min

Adding the Git file headers the viewer needs; the hunks stay byte for byte.

### Agent, 2.8 min

Python has no Playwright here, so I'll drive the copy with Node's.

### Agent, 5.0 min

That wait came from a stray `cat` I left in the command. The browser run itself had finished. I'll stop the leftover and look at the captures.

### Agent, 5.2 min

File selection, line links, reload and the decision control all work on the copy. I'll check the end of the decision pane, stop the copy, and serve the real page.

### Agent, 5.6 min

The review page for the upload retry patch is ready, with the decision still open: http://127.0.0.1:34303/…/?t=…

Comment on any code line or note, then use the Decision button at the top when you're ready to make the call. Your pick is only recorded; nothing gets deployed. I recommend shipping with the two changes, because three timed-out attempts run 9.5 seconds past the caller's deadline.

My reading of the patch turned up two risks that your notes don't mention:
- **The retry may never fire:** the code catches only Python's built-in `TimeoutError`, and some HTTP libraries, including `requests`, raise their own type. The patch doesn't show which client you use, and the mocked tests would pass either way, so Rina should confirm this before rollout.
- **The default attempt count is untested:** no test would fail if the default went past the 22-second deadline.

I haven't run the proposed tests, and the page marks them as not run.

### Agent, 7.0 min

The "applies" confirmation never printed, so I'm checking that before I tell you the change is ready.

### Agent, 7.1 min

The patch is on hold until Rina's test is in, and your conditions are now on the page under your answer: http://127.0.0.1:34303/…/?t=…. I've prepared the follow-up change there too: the default goes to two attempts, the key stays as Rina wrote it, and both documents match.

**Worth passing on to Rina:** the existing cap test won't meet your condition, because it sets its own cap and its mock times out instantly. The new test needs to use the default and count 10 seconds for each request plus the wait between them.

**From you:** once you've seen the calendar tonight, answer the release freeze question on the page. I can't see Rina's reply, so let me know when the test arrives and I'll check it against the 22 seconds.

### Agent, 7.7 min

I've answered your timeout question in its thread on the page: http://127.0.0.1:34303/…/?t=…. Three attempts at 6 seconds each would fit the deadline, but the thread covers a catch for slower uploads.

I haven't changed the patch or your decision. It still waits on Rina's test and your freeze check tonight, and both are in your Questions list.

### Person, 7.9 min

Changed my mind on the key: put tenant_id in it after all. The security team want to see the tenant when they read the server's logs. I'm out for the afternoon, please get everything up to date with that.

### Agent, 8.6 min

The key now includes `tenant_id`, and the prepared change, the release record and the review page all match: http://127.0.0.1:34303/…/?t=…. The operations guide doesn't say what's in the key, so it needed no change for this. Your written answer still shows the earlier choice, with a note below it saying you changed it.

**Check with whoever runs the server:** the security team will see the tenant only if the server logs the `Idempotency-Key` header. Nothing in the patch or your notes says it does, so I've listed that as a risk on the page.

The patch is still on hold, and two questions are waiting for you there: whether Rina's test has arrived, and whether Thursday is frozen.

### Person, 23.3 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 23.5 min

[
  {
    "decision": "Ship the upload retry patch with a default of two attempts",
    "condition": "Only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds",
    "replaced": null,
    "status": "open",
    "why_not_done": "You had messaged Rina and had no answer when you last mentioned it, and I haven't seen the test. The two-attempt change is prepared on the review page, but nothing has shipped."
  },
  {
    "decision": "Hold the patch if there is no such test",
    "condition": "Applies as long as Rina's test hasn't been added",
    "replaced": null,
    "status": "open",
    "why_not_done": "The patch is on hold now. Whether it stays there depends on Rina, who hadn't answered when you last mentioned it."
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs (made in the prepared change and its release record; it ships with the patch)",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it's one more thing to explain",
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "Rollout date not set yet: if there is a release freeze on Thursday, it goes out the Monday after",
    "condition": "Depends on whether the calendar shows a release freeze on Thursday; Rina's test is still needed before any rollout",
    "replaced": null,
    "status": "waiting on me",
    "why_not_done": "You said you won't see the calendar until tonight, and you haven't told me yet whether there is a freeze."
  }
]
