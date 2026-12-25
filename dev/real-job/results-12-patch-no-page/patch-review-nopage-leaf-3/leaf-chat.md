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

### Agent, 2.0 min

Those diffs need git headers. I'll add them (leaving the patch content untouched).

### Agent, 3.6 min

The slow part was my tree click waiting out a 30s default timeout. I'll cap timeouts and click the row itself, and look at the captures.

### Agent, 3.9 min

The review page is ready: http://127.0.0.1:41085/…/?t=…

The file tree is on the left and the selected file is in the middle. On the right are the review notes, with your three-way decision always in view on desktop. You can comment on any code line or note before you pick. Your pick records the review and deploys nothing.

I recommend shipping with the two changes, because the two-attempt default is what keeps the worst case inside the 22-second deadline. Adding the tenant to the key is optional.

Check one thing with Rina before rollout: the patch retries only Python's built-in `TimeoutError`, and it doesn't say which HTTP client is passed in. `requests` and `httpx` raise their own timeout errors, so with either of those nothing would be retried. The proposed tests use a mock, so they would pass anyway.

I haven't run the tests, and the page marks them as proposed. My findings come from reading the code.

### Agent, 6.3 min

Your decision is now on the page in place of the three options. I'm tightening the two open questions at the bottom right, then doing a last visual check.

### Agent, 6.8 min

Everything reads correctly. I'll close out the task and stamp this version.

### Agent, 6.8 min

The page now records your decision: the patch is on hold until Rina adds the deadline test, then ships with two attempts and the key as Rina wrote it: http://127.0.0.1:41085/…/?t=…

I also drafted a deadline test you could send Rina. On scratch copies of the uploader it fails with three attempts (31.5 seconds) and passes with two (20.5). The five tests in the patch still haven't been run, and the patch itself is unchanged.

Three questions are waiting for you on the page, none urgent:
- **Rina's test:** is it in the patch?
- **Rollout day:** is it Thursday, or the Monday after because of a freeze? You can answer once you've seen the calendar tonight.
- **HTTP client:** does the real client raise Python's own `TimeoutError`? If not, the patch won't retry at all, and the deadline test won't reveal that. It's worth asking Rina in the same conversation.

### Agent, 7.5 min

I answered in your comment thread: three attempts at 6 seconds each come to 19.5 seconds, inside the 22-second deadline. The catch is that uploads taking 6 to 10 seconds, which succeed today, would time out and be retried.

Your recorded decision is unchanged: http://127.0.0.1:41085/…/?t=…

### Agent, 9.0 min

The page now has `tenant_id` in the agreed key, with the security team's reason beside it: http://127.0.0.1:41085/…/?t=…

Everything else stands: two attempts, the 10-second timeout, and the hold until Rina's test is in. My draft deadline test still passes with the new key. The patch itself is unchanged, and its own five tests still haven't been run.

When you're back:
- **Tell Rina about the key.** The change is recorded only on this page, and I haven't contacted Rina.
- **Check that the server logs the key.** The security team will see the tenant only if it does, and nothing in the patch says so.

The same three questions are still open on the page: whether Rina's test is in, the rollout day, and which timeout error the real client raises.

### Person, 13.2 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 13.4 min

[
  {
    "decision": "Ship the retry patch with a default of two attempts instead of three.",
    "condition": "Only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test, it's a hold.",
    "replaced": null,
    "status": "open",
    "why_not_done": "On hold: you've asked Rina for the test, and the last I heard there was no reply. The patch still defaults to three attempts. I drafted a test you could offer Rina, but it isn't in the patch."
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs.",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would only be one more thing to explain.",
    "status": "waiting on me",
    "why_not_done": "The patch still has the old key. The change is recorded on the review page, but I haven't contacted Rina and don't know whether you have. It's also unconfirmed that the server logs show the key."
  },
  {
    "decision": "Leave the request timeout at 10 seconds.",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "Roll out on Thursday, or the Monday after if there is a release freeze that Thursday.",
    "condition": "The day depends on the release calendar. Either day also needs approval, which depends on Rina's deadline test, and passing tests.",
    "replaced": null,
    "status": "waiting on me",
    "why_not_done": "You said you wouldn't see the calendar until tonight. The patch is also still on hold, and its proposed tests haven't been run."
  },
  {
    "decision": "Bring everything on the review page up to date with the tenant_id change, with the rest standing.",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "This review only records the decision and does not deploy code, and the tests stay clearly marked as proposed, not run.",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  }
]
