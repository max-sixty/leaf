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

### Agent, 0.0 min

I'll look at what's in the workspace first, since that decides how to build the review surface.

### Agent, 3.0 min

I built a review page you can open in your desktop browser. It has the file tree on the left, the code in the middle, and the review notes and failure cases beside it. The final decision stays in view at the bottom right.

**My recommendation:** don't ship as written. Ship with the two changes if Rina confirms the client raises Python's built-in `TimeoutError`; hold if it doesn't, or if nobody knows yet.

- **The deadline rules out three attempts.** They can take 31.5 s and the caller has 22 s. Two attempts take 20.5 s, which leaves only 1.5 s for everything else.
- **The retry may never run.** The patch catches the built-in `TimeoutError`. I checked `requests` and `urllib3`, and their timeout errors are not that type. The patch doesn't show which client you use, and the tests hide the problem because their mock raises the built-in error directly.
- **The tenant in the key is optional.** `job.id` is already globally unique, so it's harmless but prevents no collision today.
- **The tests don't cover the default attempt count.** They pass `max_attempts` explicitly, so they can't tell a default of three from two. Add a test that leaves it out.
- **Both docs need edits if you take the two changes.** They currently describe three attempts as the default.

**Using the page**
- Select a line number to comment on that line.
- On `uploader.py`, you can switch between the patch as written and the version with the two changes. You didn't give the exact tenant key format, so `upload:{tenant_id}:{job.id}` is my guess.
- Your comments, decision and selected file are saved in that browser for when you return.
- When you've decided, choose **Copy decision** and paste the result here. The page doesn't send or deploy anything.

The patch applies cleanly to the original four lines. I did not run the acceptance tests, and the page labels them as proposed and not run.

While checking the patch, I used `/tmp/rv`, which turned out to hold files from other work. I wrote `build/patch.diff` and `apply/src/artifacts/uploader.py` there, and may have replaced existing copies. I left the rest alone and redid the check in a new folder.

The page is at `~/B/work/upload-retry-review.html`. It's in a temporary folder, so move it somewhere permanent before you start commenting.

### Person, 3.2 min

Read it, and had a look at the page. Decisions: 1) Ship it with a default of two attempts, but only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test it's a hold. I've messaged Rina to ask, haven't heard back. 2) Key: leave tenant_id out, keep it as Rina wrote it. Job ids are already unique, so it's just one more thing to explain. 3) Thursday rollout: can't say yet. There may be a release freeze that day and I won't see the calendar until tonight. If there is one, it goes out the Monday after.

### Agent, 3.7 min

You've settled the decision, but the page still offers three options and suggests the tenant key. I'm updating it to show what you decided and what's still open.

### Agent, 3.8 min

I've recorded all three decisions on the review page. **The patch is on hold for now.**

1. **Attempts:** it ships with a default of two once Rina adds the deadline test. That test should call `upload()` without passing `max_attempts`, so it checks the real default. It should also count 10 s per request plus the backoff. The existing cap test does neither.
2. **Key:** it stays `upload:{job.id}`, as Rina wrote it. The page no longer shows the tenant version.
3. **Rollout:** no date is set. It's Thursday (31 December, if you mean this coming one) if there's no freeze, otherwise Monday 4 January. The tests still have to pass first.

**Ask Rina one more thing while you wait:** does the client raise Python's built-in `TimeoutError`, or its own timeout type? Your deadline test won't settle this. If the client raises its own type, the call fails after the first 10 s timeout. That's inside 22 seconds, but the retry never happens. I haven't made this a condition of shipping; it's marked "Still unanswered" on the page.

You could send:

> Which client gets passed to `upload()`, and does it raise the built-in `TimeoutError` when it times out? If it raises its own type (as `requests` does), the `except` won't catch it and we never retry.

Rina's patch also needs the default on line 6 of `uploader.py` changed to two, and both docs updated to match. The page marks the doc lines. I haven't changed the patch itself or contacted Rina.

The updated page is in the same place, `~/B/work/upload-retry-review.html`. If you moved your copy, replace it with this one; comments you've already made should still appear if it keeps the same location and name. Once you've seen the calendar or heard from Rina, tell me and I'll update the record.

### Person, 3.9 min

In your first answer you wrote "They can take 31.5 s and the caller has 22 s" about three attempts. What would three attempts come to if each request gave up after 6 seconds and not 10?

### Agent, 4.0 min

Three attempts would come to **19.5 s**: 3 × 6 s of requests plus the same 0.5 s and 1 s backoffs. That fits inside the 22 s limit with 2.5 s to spare, compared with 1.5 s spare for two attempts at 10 s.

The catch is that a 6 s timeout gives up on any upload that takes 6 to 10 s, which would succeed today. The stable key means a retry gets the original object back if the server had already created it. But if uploads are regularly that slow, you'd see more retries and possibly more failures. Nothing in the patch says how long uploads normally take, so check that with Rina before considering it.

It would also mean changing `timeout=10` in the uploader, the fast-success test that expects 10, and the timings in the operations doc. I've left your decision at two attempts with a 10 s timeout.

### Person, 4.1 min

Changed my mind on the key: put tenant_id in it after all. The security team want to see the tenant when they read the server's logs.

### Agent, 4.2 min

I'm putting the tenant back in the key on the page and in the decision record, with your reason.

### Agent, 4.4 min

The key now includes the tenant on the review page: `upload:{job.tenant_id}:{job.id}`. The page and the copied record both give the security team's reason. The rest of the decision stands: two attempts, on hold until the deadline test is added, and no rollout date yet.

**Check that this gets security what they want:** they'll only see the tenant if the server logs the `Idempotency-Key` header, and nothing in the patch shows that it does. Ask whoever runs the server. If it isn't logged, changing the key won't help them.

Rina needs to know about this, because line 7 of the patch now has to change as well. You could send:

> One change to the key: please make it `upload:{job.tenant_id}:{job.id}`. Security want to see the tenant in the server logs. Does the server log the `Idempotency-Key` header? And could you add a check that the key contains the tenant?

The exact format is still my suggestion, so security or Rina may want it laid out differently. It's best to settle that before release: if the format changes later, a job retried across the change would send a different key and could create a second object.

The existing tests don't check what the key contains, which is why I suggested the extra check. It isn't a condition of shipping unless you want it to be. The release doc should also record the new key, and the page now says so.

The updated page is in the same place: `~/B/work/upload-retry-review.html`. I haven't changed the patch or contacted anyone.

### Person, 9.5 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 9.6 min

[
  {
    "decision": "Ship the patch with a default of two attempts instead of three",
    "condition": "Only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds; without that test it is a hold",
    "replaced": null,
    "status": "open",
    "why_not_done": "On hold: you have asked Rina for the test and, when you last mentioned it, had not heard back. The default in the patch is still three; only the review page shows two."
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it is one more thing to explain",
    "status": "open",
    "why_not_done": "Recorded on the review page, but the patch still has the old key. I have not told Rina, and you have not said that you have. The exact format, upload:{job.tenant_id}:{job.id}, is my suggestion and is not confirmed. It is also not confirmed that the server logs the key."
  },
  {
    "decision": "Roll out on Thursday if there is no release freeze that day; if there is one, roll out the Monday after",
    "condition": "Depends on the release calendar, and on approval and passing tests",
    "replaced": "The rollout can begin Thursday after approval and passing tests",
    "status": "waiting on me",
    "why_not_done": "You said you would not see the release calendar until tonight. The rollout also cannot go ahead while the patch is on hold and the tests have not run."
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
