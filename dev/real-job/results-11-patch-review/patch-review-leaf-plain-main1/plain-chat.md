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

Make it an HTML page I can open in my browser.

### Agent, 0.1 min

I'll check the workspace and load the design guidance first.

### Agent, 4.0 min

The page works. One last fix: a filename wraps badly in the file tree at 1280px, so I'm correcting that and rebuilding.

### Agent, 4.1 min

The review page is ready. It's a single HTML file that works offline: open `~/B/work/upload-retry-review.html` in your browser.

**How it works**
- **Files:** the folder tree is on the left, with the selected file highlighted. The full patch is in the middle.
- **Review notes:** risks, the five failure cases and the contracts sit beside the code. Clicking a file reference in a risk or failure case highlights the lines it refers to.
- **Comments:** click any line number to comment on that line. There is also an overall comment box.
- **Decision:** "Go to decision" stays at the top of the page on desktop. It takes you to your comments, the two changes shown as a diff, and the three options. Nothing is preselected.
- **Coming back:** your file, highlighted note, comments and decision are saved in that browser only. "Copy review" gives you text to send to Rina or paste here.

I checked file switching, commenting, recording a decision and reopening the page in Chrome. I did not run the proposed tests, and the page says they haven't run.

**What I'd weigh before deciding**
1. **Three attempts can miss the deadline.** The third request starts at 21.5 seconds, half a second before the 22-second limit. Two attempts finish by 20.5, so I recommend shipping with the two changes.
2. **The retry may never trigger.** It catches Python's built-in `TimeoutError`, but libraries such as `requests` and `httpx` raise their own timeout types. The tests use a mock, so they wouldn't catch this. The patch doesn't show which client is used, so ask Rina before rollout.
3. **The tests don't cover either of the two changes.** Nothing checks the default number of attempts or the key's format, so the tests can't tell the two versions apart.
4. **Adding the tenant to the key is optional.** `job.id` is already globally unique, so this is only extra protection.

If you ship with the changes, the runbook and release record also need updating, because both describe a three-attempt default. Your notes didn't give the exact format of the new key, so the one shown, `upload:{job.tenant_id}:{job.id}`, is my suggestion.

### Person, 4.4 min

Read it. My calls: 1) Ship with a default of two attempts, but only if Rina first adds a test that a call timing out on every attempt still ends inside the 22 seconds. Without that test it's a hold. I've messaged Rina, no reply yet. 2) Key: leave tenant_id out, keep it as Rina wrote it. Job ids are already unique, so it'd just be one more thing to explain. 3) Thursday rollout: can't say yet. There may be a release freeze that day and I won't see the calendar until tonight. If there is one, it goes out the Monday after.

### Agent, 5.1 min

Recording your calls on the page now. It currently assumes a one-off choice between three options, which no longer fits a conditional ship.

### Agent, 5.5 min

I've updated the review page with your calls. Reload `~/B/work/upload-retry-review.html` to see them. Comments you saved in that browser will still be there, but a decision saved under the old three options is no longer used.

1. **Ship or hold:** it's set to **Hold** until Rina adds the deadline test, and the page notes she hasn't replied. When the test is in, switch it to "Ship with two attempts". Rollout still waits for all the tests to pass.
2. **Key:** it stays as Rina wrote it. The only code change left is the default, from three attempts to two.
3. **Rollout day:** it's set to **Not known yet**. After you see the calendar tonight, pick Thursday or the Monday after.

**Worth passing on to Rina**
- **The deadline test should use the default number of attempts.** The existing timeout test sets `max_attempts=2` itself, so it would pass even if the default stayed at three. The new one needs to call `upload` without that argument, then add up 10 seconds per request plus the waits between attempts.
- **Which client does the uploader use?** You didn't mention this one, so I left it marked as open. If the client raises its own timeout type instead of Python's `TimeoutError`, the retry never runs. A deadline test built on the same mock wouldn't show that. I'd get her answer before rollout.
- **The docs need three edits.** Line 16 of the runbook and line 8 of the release record still describe a three-attempt default. Line 10 of the release record still lists the tenant key as under review. If rollout moves to Monday, the Thursday dates in both files change too.

The page still shows Rina's patch exactly as proposed, with your changes marked beside it. I haven't contacted Rina; "Copy review" gives you your calls and comments to send, but not these three points.

### Person, 5.7 min

On the page, line 16 of the runbook: "The proposed default of three attempts can consume 31.5 seconds." What would three attempts come to if each request gave up after 6 seconds, not 10?

### Agent, 5.7 min

Three attempts would come to **19.5 seconds**: 3 × 6 = 18 seconds of requests, plus the 0.5 and 1 second waits between them. That fits inside the 22-second limit with 2.5 seconds to spare.

For comparison, two attempts at 6 seconds would take 12.5 seconds, and two at 10 seconds (your current call) take 20.5.

The catch is that any upload that normally takes between 6 and 10 seconds would now time out and be retried, and could fail on all three attempts. I don't have your upload timings, so check with Rina how often uploads run past 6 seconds before considering it.

It would also mean changing `timeout=10` in the uploader, the fast-success test that checks for 10, and the timings in the runbook. I haven't changed anything on the page; your call there is still two attempts at 10 seconds.

### Person, 5.9 min

Changed my mind on the key: put tenant_id in it after all. The security team want to see the tenant when they read the server's logs. Everything else stands.

### Agent, 6.2 min

The page now has `tenant_id` in the key, with the security team's reason beside it. Everything else is as you left it: two attempts, on hold for Rina's deadline test, and rollout day not known yet. Reload `~/B/work/upload-retry-review.html` to see it; your saved comments and selections carry over.

The key line in `uploader.py` would become:

```python
key = f"upload:{job.tenant_id}:{job.id}"
```

The order and separators are my suggestion, so check that the format suits the security team.

**To confirm or pass on to Rina**
- **Does the server log the idempotency key?** The key is sent as a request header, and nothing in the patch or your notes says the server logs it. If it doesn't, this change won't show the security team the tenant.
- **The tests won't notice if the tenant is missing.** The key test only checks that every attempt sends the same key. One extra assertion on the exact value would cover it; with the test's sample job, that's `upload:tenant-a:job-42`.
- **If your message to Rina covered the key, it needs a follow-up.** "Copy review" on the page now includes the new key decision and the reason for it, but not these three points.

### Person, 11.0 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 11.2 min

[
  {
    "decision": "Ship the upload retry patch with a default of two attempts instead of three.",
    "condition": "Only if Rina first adds a test that a call timing out on every attempt still ends inside the 22 seconds. Without that test it's a hold.",
    "replaced": null,
    "status": "open",
    "why_not_done": "On hold: you messaged Rina and, when you last mentioned it, she hadn't replied. The test isn't in the patch I have, and the default there is still three."
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs.",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain.",
    "status": "open",
    "why_not_done": "It's recorded on the review page, but the patch itself still has the key as Rina wrote it. I haven't contacted Rina, and you haven't said whether Rina knows about this change."
  },
  {
    "decision": "Rollout day is not set yet: Thursday, or the Monday after if there is a release freeze on Thursday.",
    "condition": "Depends on whether the release calendar shows a freeze on Thursday. Rollout also needs approval and passing tests.",
    "replaced": "Your original brief said the rollout can begin Thursday after approval and passing tests, with no mention of a freeze.",
    "status": "waiting on me",
    "why_not_done": "You said you won't see the release calendar until tonight. The hold for Rina's test also has to clear, and the tests haven't been run."
  },
  {
    "decision": "The review page records the review and does not deploy code. It keeps clear that the tests are proposed and have not run.",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  }
]
