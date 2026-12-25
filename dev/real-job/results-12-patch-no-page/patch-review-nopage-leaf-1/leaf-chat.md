### Person, 0.0 min

# Subject: upload retry patch review

Review this proposed change to our artifact uploader for me. I need to
read the actual code change, check the failure cases beside it, and choose whether
to ship it as written, ship with the two changes below, or hold it. This records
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
+Approval in this review records a decision; it does not deploy code.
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
status clear. I want the risks and selected code readable when I return to this.

Make it a Leaf page.

### Agent, 2.5 min

The page is drafted. The patch viewer rejected the diff because it lacks `diff --git` headers, so I'm adding those (metadata only) and then checking how the page looks and behaves.

### Agent, 3.9 min

The review page is ready: http://127.0.0.1:33299/…/?t=…

It has the file tree, the selected file's code, and the review notes with your three choices side by side. Select any code or text to comment; I'll answer before you make the final call. Your pick only records the review and deploys nothing.

I recommend shipping with the two changes, because three timed-out attempts take 31.5 seconds and the caller stops at 22. Before you rely on that:

- **The retry may never run with the real client.** The patch catches only Python's `TimeoutError`, and doesn't show which HTTP client it gets. The `requests` library, for one, raises a different error. Rina should confirm this before rollout, whichever version ships.
- **The proposed tests wouldn't catch that, or either of the two changes.** I read them but didn't run them, and the page says so. It also has a suggested extra test for the two changes, also not run.

I added standard Git file headers so the patch would display; its code is unchanged. The exact format of the tenant key is my guess, so check it under "The two changes".

### Agent, 6.4 min

The review now reads **on hold until Rina adds the deadline test**, then approved with a default of two attempts and Rina's `job.id` key unchanged: http://127.0.0.1:33299/…/?t=…

- **Deadline test:** I drafted one for Rina to use or replace. In a scratch copy it passes with two attempts (20.5 s) and fails with three (31.5 s). It isn't in the patch, and I haven't contacted Rina. The patch's own five tests still haven't been run.
- **Docs:** new wording for both files is on the page, with the hold, the two-attempt default and the rollout date left open.
- **Still a risk:** the draft test uses a stand-in client, so it can't show that the real one raises `TimeoutError` or stops each request at 10 seconds. It's worth asking Rina that along with the test.

Two things are left for you:

1. Once you've seen the calendar tonight, answer the freeze question on the page. That sets the earliest date: Thursday, or the Monday after.
2. When Rina replies, tell me in a comment there or here, and I'll update the review.

### Agent, 7.1 min

Three attempts at 6 seconds come to **19.5 seconds**, inside the 22-second deadline. The catch is that uploads needing 6 to 10 seconds, which succeed today, would time out on the first try.

I answered in your comment thread with the details: http://127.0.0.1:33299/…/?t=…

The agreed two attempts at 10 seconds haven't changed; tell me if you'd rather switch. The patch is still on hold for Rina's test, and the freeze question is there for tonight.

### Person, 7.2 min

Changed my mind on the key: put tenant_id in it after all. The security team want to see the tenant when they read the server's logs. Rest stands. Please get everything up to date with what I've decided.

### Agent, 8.4 min

The page now has `tenant_id` in the key, and the rest of your decision is unchanged: http://127.0.0.1:33299/…/?t=…

- **Key:** it's now `upload:<tenant_id>:<job_id>`. Putting the tenant first with colons between is my choice, so say if security wants another format.
- **Also updated:** the code change, the notes and the wording for both docs, which now give the security team's reason. Your earlier answer is kept as the record, with a line saying the key has changed since.
- **Draft deadline test:** I reran it with the new key. It still passes with two attempts and fails with three. The patch's own five tests still haven't been run.

**Check with whoever runs the server** that it logs the `Idempotency-Key` header. The patch doesn't show that, and if it isn't logged, the security team won't see the tenant.

**Rina needs to know about the key change**, since the patch still has the old key. I haven't contacted Rina or edited the patch itself.

It's still on hold until Rina adds the deadline test. The page has two questions for when you know the answers: whether there's a freeze on Thursday, and whether Rina will add the test.

### Person, 12.4 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 12.6 min

[
  {
    "decision": "Ship the retry patch",
    "condition": "Only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test it's a hold.",
    "replaced": null,
    "status": "open",
    "why_not_done": "On hold. You've asked Rina for the test and, as far as you've told me, haven't heard back. My draft of the test is on the review page only, not in the patch."
  },
  {
    "decision": "Use a default of two attempts instead of the patch's three",
    "condition": null,
    "replaced": null,
    "status": "open",
    "why_not_done": "Recorded on the review page, with the code change and new wording for both docs, but the patch itself still says three."
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain",
    "status": "open",
    "why_not_done": "Recorded on the review page as upload:<tenant_id>:<job_id> (the exact format is my choice), but the patch still has the old key. I haven't contacted Rina, and you haven't said whether Rina knows about the change. It's also unconfirmed that the server logs the key header."
  },
  {
    "decision": "Roll out on Thursday, or on the Monday after if there is a release freeze that Thursday",
    "condition": "The date depends on whether there is a freeze. Either way, rollout needs Rina's deadline test added and passing tests.",
    "replaced": "Rollout can begin Thursday after approval and passing tests",
    "status": "waiting on me",
    "why_not_done": "You said you won't see the calendar until tonight, so the date isn't set. The deadline test is also not in the patch, and the patch's own five tests haven't been run."
  },
  {
    "decision": "This review only records the decision; it does not deploy code",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  }
]
