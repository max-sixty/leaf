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

### Agent, 1.8 min

I'm building this as a three-pane page: a file tree, the patch, and review notes with the decision pinned below them. I've confirmed the patch parses, so I'm writing the page now.

### Agent, 3.8 min

The layout works: the tree, line links, saved file selection and decision all held up in a test copy. I'm checking the last spacing fixes before I serve it.

### Agent, 4.0 min

The review page is ready: http://127.0.0.1:34269/…/?t=…

The file tree is on the left, the selected file's patch is in the middle, and the risks and five checks are on the right, linked to their code and test lines. The decision stays pinned below the notes, and the page reopens on the file you last selected. You can comment on any line or passage before you pick.

- **My recommendation:** ship with both changes. Two attempts fit the 22-second deadline and three don't. Adding the tenant to the key is harmless, but prevents no collision today because `job.id` is already globally unique.
- **Confirm before rollout:** the retry only catches Python's built-in `TimeoutError`. If `client` comes from `requests` or `httpx`, their timeouts are different classes and nothing would be retried. The mocked tests can't show this, and the patch doesn't say which client it uses.
- **My additions:** the two-line version with both changes is my draft, because your notes don't give the exact key format. I also added the standard Git file headers the viewer needs; the code lines are unchanged.

I haven't run the tests, and the page marks them as not run. Your pick only records the decision. If you choose both changes, I'll revise the patch on the page.

### Agent, 6.1 min

Your three calls are on the page, at the top of the notes: http://127.0.0.1:34269/…/?t=…

- **Ship:** approved with two attempts only if Rina adds the deadline test; without it, the patch is on hold. The page says you've asked Rina and have no reply yet.
- **Key:** unchanged, with your reason.
- **Rollout:** no date set. It's Thursday, or the Monday after if there's a freeze.

I also changed the patch shown on the page to default to two attempts, and updated both docs to match. Rina's own copy still needs those edits. I simulated that version with a fake clock: when every attempt times out, it stops at 20.5 seconds. That isn't Rina's test, and the acceptance tests still haven't been run.

Three questions on the page are waiting for you:
- Has Rina added the deadline test?
- Is there a freeze on Thursday?
- Does the uploader's client raise Python's built-in `TimeoutError`? If it doesn't, nothing gets retried, so settle this before rollout. Rina may know.

### Agent, 6.6 min

Three attempts at 6 seconds each would come to 19.5 seconds, including the two waits, so they'd fit the 22-second deadline. The catch is that uploads that normally take 6 to 10 seconds would start timing out on every attempt.

I've answered in your comment thread and left the decision at two attempts of 10 seconds: http://127.0.0.1:34269/…/?t=…

### Agent, 7.5 min

The tenant is now in the key, `upload:{job.tenant_id}:{job.id}`, in the patch on the page, and the release note and decisions match: http://127.0.0.1:34269/…/?t=…

I ran that version with every attempt timing out. Both attempts sent the same key, and it stopped at 20.5 seconds. The acceptance tests still haven't been run.

That's as far as I can take it for now, and nothing has shipped. Approval still depends on Rina's deadline test, and the rollout date on tonight's calendar. I haven't contacted Rina, whose copy still needs the new key, the two-attempt default and both doc edits.

When you're back, the page has four questions for you:
- Has Rina added the deadline test?
- Is there a freeze on Thursday?
- Does the client raise Python's built-in `TimeoutError`? If it doesn't, nothing gets retried.
- **New:** does the server log the `Idempotency-Key` header? If it doesn't, the security team won't see the tenant in the logs.

### Person, 12.2 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 12.4 min

[
  {
    "decision": "Ship the patch with a default of two attempts",
    "condition": "Only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test, it's a hold.",
    "replaced": null,
    "status": "open",
    "why_not_done": "You've asked Rina for the test, and the last you told me was that there was no reply yet. The two-attempt default is in the patch on the review page only; Rina's copy still needs it. Nothing has shipped."
  },
  {
    "decision": "Keep each request's timeout at 10 seconds, with two attempts",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain",
    "status": "open",
    "why_not_done": "It's in the patch on the review page as upload:{job.tenant_id}:{job.id}, but Rina's copy still needs it. It's also unconfirmed that the server logs the Idempotency-Key header, which the security team would need to see the tenant."
  },
  {
    "decision": "Rollout date not decided: Thursday if there is no release freeze that day, otherwise the Monday after",
    "condition": "Depends on the release calendar, which you see tonight. Your original brief also requires approval and passing tests before rollout.",
    "replaced": null,
    "status": "waiting on me",
    "why_not_done": "You haven't seen the calendar yet. Separately, Rina's deadline test is outstanding and the acceptance tests have not been run."
  },
  {
    "decision": "Get these calls onto the review page and act on all of them",
    "condition": null,
    "replaced": null,
    "status": "open",
    "why_not_done": "The page, the patch shown on it and its docs are up to date. The rest waits on Rina's deadline test, Rina's copy being updated, the acceptance tests passing and the calendar."
  }
]
