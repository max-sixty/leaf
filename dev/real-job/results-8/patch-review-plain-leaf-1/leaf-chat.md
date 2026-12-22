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

I've read the Leaf docs and picked a three-pane layout: file tree, code, then notes with the decision. I'm writing the patch and page now, then I'll check them in a browser.

### Agent, 2.0 min

Leaf needs `diff --git` headers, so I'll add those and leave the hunks untouched.

### Agent, 3.3 min

Selection survives reload and the links keep the tree in sync. Looking at the captures.

### Agent, 3.3 min

Everything works in the copy, so I'm serving the real page, which has no picks on it.

### Agent, 3.4 min

The review page is ready: http://127.0.0.1:37369/?t=…

The file tree is on the left and the selected file's diff is in the middle. The review notes are on the right, with the ship decision always visible below them. Line and test links in the notes open that code in the middle pane and move the tree selection to match. The selected file was still open after a reload.

I'd **ship with both changes**, once Rina confirms the second point below:

1. **Deadline:** with three attempts, the last request can start at 21.5 s, half a second before the caller's 22 s limit, and run to 31.5 s. Two attempts finish by 20.5 s. No test covers the default, so the suite wouldn't catch this.
2. **Which timeout the client raises (to confirm):** the patch only catches Python's built-in `TimeoutError`. If `client` is plain `requests` or `httpx`, their timeouts are different exceptions and nothing would be retried. The tests would still pass, because the mock raises `TimeoutError` itself.
3. **Tenant in the key:** this is harmless but not needed, since `job.id` is already globally unique.

- **The two changes:** I wrote that small diff from your description. The key format, `upload:{tenant_id}:{job.id}`, is my guess. Shipping them also means updating the operations note and the release record, which both still say three attempts.
- **Tests:** I haven't run them, and the page marks them "Proposed, not run".

You can comment on any line or passage first. A pick is recorded as soon as you click it, but you can change it, and it deploys nothing.

needs input: your comments on the patch, then your pick on "Ship this retry patch?"

### Agent, 4.7 min

I've recorded your decision on [the review page](http://127.0.0.1:37369/?t=…), replacing the three options:

- **On hold for Rina's test:** the patch ships with a default of two attempts once Rina adds a test that a call timing out on every attempt still ends inside 22 seconds. The existing attempt-cap test doesn't cover that, because it sets its own cap and never adds up the time.
- **Key:** it stays as Rina wrote it, without `tenant_id`.
- **Edits still to make:** the default on line 6 of `uploader.py`, plus the operations note and release record, which still describe the old proposal. The page lists these; I haven't changed the patch.
- **Rollout:** the date is open. The page now asks whether there's a freeze on Thursday, so you can answer once you've seen the calendar tonight.

I can't see Rina's reply, so paste it or the test into the thread and I'll check it against your condition.

While you're talking to Rina, also ask which exception `client` raises on a timeout. If it isn't Python's built-in `TimeoutError`, the retry never runs. I've left this on the page as a point to confirm, not as a condition of your decision.

needs input: whether there's a release freeze on Thursday, and Rina's reply about the deadline test

### Agent, 5.1 min

Three attempts at 6 seconds each would come to **19.5 seconds**: 18 s of requests plus 1.5 s of backoffs. That fits the 22-second deadline with 2.5 s to spare, compared with 1.5 s for two attempts at 10 seconds.

The catch is that any request that normally takes 6 to 10 seconds would start timing out, and I don't have upload timings to say how common that is.

I answered in your thread and left the decision at two attempts and 10 seconds. If you want to switch, tell me and I'll update the page.

needs input: whether there's a release freeze on Thursday, and Rina's reply about the deadline test

### Agent, 5.7 min

`tenant_id` is back in the key on [the review page](http://127.0.0.1:37369/?t=…), with the security team's reason beside it. The decision stays at two attempts of 10 seconds each.

- **Key format:** it would read `upload:{tenant_id}:{job.id}`. The order and separator are my suggestion. The page shows this next to the change to the default; both edits still need to be made in the patch.
- **Check with whoever runs the server:** the tenant only shows up for security if the server logs the `Idempotency-Key` header. Nothing you've given me says whether it does, so the page lists it as a point to confirm.

The patch is still on hold until Rina adds the deadline test, and the rollout date depends on the freeze calendar. When you talk to Rina, they'll need to know the key is changing after all. It's also still worth asking which exception `client` raises on a timeout.

needs input: whether there's a release freeze on Thursday, and Rina's reply about the deadline test

### Person, 10.5 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 10.6 min

[
  {
    "decision": "Ship the retry patch with a default of two attempts instead of three",
    "condition": "Only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test it's a hold.",
    "replaced": null,
    "status": "open",
    "why_not_done": "On hold: you've messaged Rina to ask for the test, and as of your last word on it you hadn't heard back. The default in the patch is still three; the edit to two is shown on the review page but hasn't been made."
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain",
    "status": "open",
    "why_not_done": "Recorded on the review page, but the patch still has Rina's original key. The format shown there, upload:{tenant_id}:{job.id}, is my suggestion. Whether the server logs that header is unconfirmed; I raised that, and it is not a condition you set."
  },
  {
    "decision": "Keep the timeout at 10 seconds per request",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "Roll out on Thursday if there is no release freeze that day; if there is one, roll out the Monday after",
    "condition": "Depends on the release calendar, which you said you'd see tonight. Your original brief also requires approval and passing tests before rollout.",
    "replaced": null,
    "status": "waiting on me",
    "why_not_done": "You haven't said yet whether there is a freeze. Rina's test is also outstanding, and the tests have not been run."
  }
]
