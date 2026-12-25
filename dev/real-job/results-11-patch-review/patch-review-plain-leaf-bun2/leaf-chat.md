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

### Agent, 2.1 min

The page is built and passes Leaf's checks. Next I'm looking at how it renders and trying its controls on a copy before I hand it over.

### Agent, 2.5 min

The pinned decision is crowding out the review notes. I'm moving it to a slim bar across the bottom and widening the code.

### Agent, 3.4 min

Switching files works, and the selected file survives a reload. Now checking the screenshots.

### Agent, 3.5 min

The review page is ready: http://127.0.0.1:43949/…/?t=…

The file tree is on the left, the selected file in the middle, and the risks and failure cases on the right with links to the exact code and test lines. The ship or hold choice stays along the bottom. You can comment on any code line or note before you pick. Reloading keeps your selected file.

I recommend shipping with the two changes, because three attempts can run 9.5 seconds past the caller's deadline. Two things to know before you rely on that:

- **Retries might never happen:** the patch doesn't show which HTTP client it uses. Timeouts from `requests` and `httpx` aren't Python's `TimeoutError`, so neither would trigger a retry if used directly. The mocked tests can't catch this.
- **The tests don't check the default number of attempts:** from reading them, all five would pass with either two or three. I haven't run them, and the page marks them as not run.

Your notes don't give an exact format for the tenant-and-job key, so the one shown on the page is my suggestion. Your pick only records the review; nothing gets deployed.

### Agent, 4.7 min

The longer answer is pushing the code up, so I'm tightening the bottom bar.

### Agent, 4.8 min

Your decision is on the page, and I'm treating the patch as **on hold until Rina's test is in**: http://127.0.0.1:43949/…/?t=…

- **For Rina's test:** none of the five existing tests covers this. The closest one sets its own cap and never checks total time. The new test needs to use the default number of attempts and count 10 seconds for each mocked request; otherwise it would pass even with three attempts.
- **Still to change:** I haven't edited the patch. The default needs to go from 3 to 2 in the uploader, and the operations doc and release record both need to match. The key stays as Rina wrote it, without `tenant_id`.

I haven't contacted Rina. The page has two open questions for when you know more: whether Rina's test is going in, and whether there's a freeze on Thursday. If there is, I'll change the rollout on the page to the Monday after.

### Agent, 5.2 min

I answered your timeout question in its thread on the operations doc: three attempts at 6 seconds each come to 19.5 seconds, 2.5 inside the deadline. The catch is that uploads taking 6 to 10 seconds to answer succeed today, but would start timing out and retrying.

Your decision stands as you wrote it, and the patch is still on hold for Rina's test: http://127.0.0.1:43949/…/?t=…

### Agent, 7.0 min

My part is finished. The patch on the page now puts the tenant in the key (`upload:<tenant>:<job>`, a format I chose) and defaults to two attempts. Both docs match your decision, including the Monday fallback: http://127.0.0.1:43949/…/?t=…

I simulated the revised uploader with every request timing out. It stopped at 20.5 seconds and sent the same key both times. That doesn't replace Rina's test, and the acceptance tests still haven't been run.

It's **still on hold**, with these left for when you're back:

- **Rina:** the 22-second test still has to be written. My edits exist only on the page, so Rina also needs to apply them. I haven't contacted Rina.
- **Security team:** ask whether the server logs the `Idempotency-Key` header. Nothing in the patch or your notes says it does, and without that they won't see the tenant.
- **Rollout date:** Thursday or the Monday after, once you've seen the freeze calendar tonight.

### Person, 10.7 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 10.8 min

[
  {
    "decision": "Ship the retry patch",
    "condition": "Only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. No test = hold.",
    "replaced": null,
    "status": "open",
    "why_not_done": "On hold: you messaged Rina to ask for the test and, when you last mentioned it, had not heard back. I haven't contacted Rina. The page asks you to tell me what Rina says. The existing acceptance tests have not been run either, and rollout needs passing tests."
  },
  {
    "decision": "Default to two attempts",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": "Done in the patch and both docs on the review page only. Rina still has to apply the edits to the real code."
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain",
    "status": "done",
    "why_not_done": "Done in the patch and both docs on the review page only, as upload:<tenant>:<job>, a format I chose. Rina still has to apply it. It is not confirmed that the server logs the Idempotency-Key header; the page asks you to check, and without that the security team won't see the tenant."
  },
  {
    "decision": "Roll out on Thursday",
    "condition": "If there is a release freeze that day, it goes out the Monday after. Either way it still needs Rina's test and passing tests.",
    "replaced": null,
    "status": "waiting on me",
    "why_not_done": "You said you can't confirm the date until you see the freeze calendar tonight. Both docs already state the Monday fallback."
  },
  {
    "decision": "Finish up whatever is mine (Claude's) to do while you are out for the afternoon",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  }
]
