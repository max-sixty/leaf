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

### Agent, 0.1 min

I'll check the working directory and the plugin directory before building the review page.

### Agent, 2.9 min

The patch applies cleanly. The suspicion holds too: `requests`' timeout class isn't a `TimeoutError`, so that belongs in the review. Now I'll build the page.

### Agent, 3.5 min

I recommend shipping with the two changes, once Rina confirms which timeout error the HTTP client raises. I've built a review page where you can read the patch, comment and record your decision; open it in your desktop browser:

`~/B/work/upload-retry-review.html`

**What I found**
- **Fix before shipping:** the default of three attempts can take 31.5 s, which is 9.5 s past the caller's 22-second deadline. Two attempts take at most 20.5 s.
- **Confirm before rollout:** the code only retries Python's built-in `TimeoutError`, and the patch doesn't show which HTTP client is used. The `requests` library, for example, raises a timeout error that isn't a `TimeoutError`, so the retry would never run. The proposed tests wouldn't catch this, because their mock raises `TimeoutError` directly.
- **Test gap:** no test checks the default number of attempts, so the proposed tests can't tell two from three.
- **Optional:** the tenant ID in the key is harmless but not needed, because `job.id` is already globally unique.
- **Docs:** if you choose the two changes, both documents need updating because they still describe three attempts as the default.

The rest matches your contracts: the key stays the same across attempts, a 403 is raised immediately, and the last timeout is re-raised.

**Using the page**
- **Files:** the directory tree is on the left, with the selected file highlighted. `uploader.py` can also be shown with the two changes applied; I wrote that version's key format, `upload:{tenant_id}:{job.id}`, from your description.
- **Notes and failure cases:** these sit beside the code, and their links jump to the relevant lines.
- **Comments and decision:** select a line number to comment. The Decision button at the top right is always visible.

Your comments, decision and place in the code are saved only in that browser. When you've decided, use **Copy record** and paste the result here so I can see it.

I haven't run the acceptance tests, and the page labels them as proposed and not run. I only confirmed that the patch applies cleanly and its Python compiles.

### Person, 3.6 min

Read it, thanks. Decisions: ship with a default of two attempts, but only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test it's a hold. I've messaged Rina to ask, no reply yet. Key: leave tenant_id out, keep it as Rina wrote it. Job ids are already unique so it'd just be one more thing to explain. Thursday rollout: can't say yet, there may be a release freeze that day and I won't see the calendar until tonight. If there is one, it goes out the Monday after.

### Agent, 4.1 min

I'll update the page to match. None of its three options fits what you decided, and as it stands it could record the wrong thing.

### Agent, 4.2 min

I've updated the review page with your decisions. Its status is now **hold until Rina adds the deadline test**. Reload it to see the changes; any comments you saved are kept.

**Recorded**
- **Attempts:** ship with a default of two, but only once there's a test that a call timing out on every attempt still ends inside 22 seconds.
- **Key:** stays as Rina wrote it, `upload:{job.id}`. The agreed code change is now just the default on line 6.
- **Rollout:** no date yet. It's Thursday if there's no freeze, otherwise the Monday after.

**Worth adding to your message to Rina**
- **Leave `max_attempts` out of the new test's call.** The existing timeout test passes `max_attempts=2` itself, so it would pass even if the default stayed at three. The new test also has to count the 10-second timeouts plus the backoff, because mocked calls return instantly.
- **Which timeout error does the HTTP client raise?** This is still unanswered, and the new test won't settle it if it uses the same mock. If the client doesn't raise Python's built-in `TimeoutError`, the retry never runs. I've listed it as open on the page, but not as a condition for shipping, since you didn't make it one.

**Still open**
- Rina's reply and the test.
- Your calendar check tonight.
- Both documents still describe three attempts, and the release record still gives Thursday as the earliest rollout.

I haven't changed the patch or contacted Rina. Send me Rina's reply and what the calendar says, and I'll update the record.

### Person, 4.3 min

You wrote "the default of three attempts can take 31.5 s, which is 9.5 s past the caller's 22-second deadline". What would three attempts come to if each request gave up after 6 seconds and not 10?

### Agent, 4.4 min

Three attempts would come to **19.5 s**: 3 × 6 s of requests plus the same 1.5 s of backoff (0.5 s + 1 s). That fits inside the 22-second deadline with 2.5 s to spare, slightly more than the 1.5 s you get with two attempts at 10 seconds.

The catch is that any upload that normally takes between 6 and 10 seconds would now time out and be retried, where today it succeeds. The idempotency key prevents duplicate objects, but if the server is consistently that slow, all three attempts could fail. Whether 6 seconds is safe depends on how long real uploads take, which nothing in the patch shows.

It would also mean changing `timeout=10` on line 12 of `uploader.py`, the fast-success test that checks for 10, and the timings in `upload-retries.md`. I've left your recorded decision at two attempts with the 10-second timeout.

### Person, 4.5 min

Changed my mind on the key: put tenant_id in it after all. The security team want to see the tenant when they read the server's logs.

### Agent, 4.7 min

I'll put the tenant back in the key on the page and in the record.

### Agent, 4.7 min

The review page now has `tenant_id` in the key, with the security team's logging need as the reason. Reload to see it. The agreed code changes are both in `uploader.py`:

- **Line 6:** the default becomes two attempts.
- **Line 7:** the key becomes `upload:{job.tenant_id}:{job.id}`. I chose that format, so Rina or the security team may prefer another.

Retries work the same way, because the key is still built once before the loop and stays unique per job.

**Check with the security team or whoever runs the server:** do its logs actually record the `Idempotency-Key` header? Nothing in the patch or your notes says so, and if they don't, this change won't show them the tenant. I've added it to the open items.

**Tell Rina:** the key change is new since your message. None of the proposed tests check what the key contains, so it's worth asking for one that expects the tenant in it. The release record also needs to mention the new key.

Everything else stands: it's still a hold until the deadline test is added, and the rollout date depends on tonight's calendar check. I haven't changed the patch itself or contacted anyone.

### Person, 9.7 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 9.8 min

[
  {
    "decision": "Ship the uploader patch with a default of two attempts instead of three",
    "condition": "Only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds",
    "replaced": null,
    "status": "open",
    "why_not_done": "The test hasn't been added as far as I know, and the patch still has a default of three. You messaged Rina to ask for the test and had no reply when you told me."
  },
  {
    "decision": "Hold the patch",
    "condition": "Applies as long as Rina's 22-second test is missing",
    "replaced": null,
    "status": "open",
    "why_not_done": "This is the current state. It lifts when Rina adds the test."
  },
  {
    "decision": "Put tenant_id in the idempotency key, so the security team can see the tenant when they read the server's logs",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain",
    "status": "open",
    "why_not_done": "It is recorded on the review page, but the patch still has Rina's original key. You haven't said whether Rina knows about this change."
  },
  {
    "decision": "Roll out on Thursday",
    "condition": "Only if there is no release freeze that day, and the hold has been lifted",
    "replaced": null,
    "status": "waiting on me",
    "why_not_done": "You said you can't confirm Thursday until you see the release calendar tonight. The hold is also still in place."
  },
  {
    "decision": "Roll out on the Monday after instead",
    "condition": "Only if there is a release freeze on Thursday, and the hold has been lifted",
    "replaced": null,
    "status": "waiting on me",
    "why_not_done": "It depends on the same calendar check tonight. The hold is also still in place."
  },
  {
    "decision": "This review only records the decision; it does not deploy code",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "Keep it clear that the tests are proposed acceptance checks and have not been run",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  }
]
