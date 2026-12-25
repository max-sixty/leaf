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

I'll check the workspace and load the page design guidance first.

### Agent, 1.0 min

I'm checking the patch itself first, so the line references on the page come from the real files.

### Agent, 3.0 min

The patch applies cleanly and the line numbers are confirmed. Next I'm building the page around the verbatim diff.

### Agent, 3.3 min

Everything works; a few small alignment and wording fixes remain.

### Agent, 3.4 min

The review page is ready. It's a single HTML file that works offline: `~/B/work/upload-retry-review.html`

**How it works**
- **Layout:** the file tree is on the left with the selected file highlighted, the code is in the middle, and the review notes are on the right.
- **Failure cases:** each one links to its code and test lines. Selecting a link opens the right file and highlights them.
- **Comments:** select a line number to comment on that line, or use the overall comment box.
- **Final call:** "Go to decision" stays in the header. You can change a recorded decision later.
- **Coming back:** your selected file, comments and decision are saved, but only in that browser. "Copy review record" gives you the text to send to Rina or paste back here.

**What I found reviewing the patch**
My recommendation is to ship with the two changes, once you've checked the first point below.

1. **The retry may never happen.** The code catches only Python's built-in `TimeoutError`, and timeouts from `requests` and `httpx` are not that type. If `client` is one of those without a wrapper, the first timeout goes straight to the caller. The tests can't show this because their mock raises `TimeoutError` directly.
2. **Three attempts miss the deadline.** The worst case is 31.5 seconds against 22. Two attempts take 20.5, so that change is needed.
3. **The tenant in the key is optional.** `job.id` is already globally unique, so adding `tenant_id` is harmless but doesn't prevent any collision.
4. **No test covers the default number of attempts.** Someone could later raise it past the deadline without a test failing.
5. **The docs need updating if you approve.** The release record still says it's awaiting review, and both docs describe a three-attempt default.

You didn't include the text of the alternative patch, so the key format shown for it, `upload:{tenant_id}:{job.id}`, is my suggestion.

I didn't run the acceptance tests, and the page marks them as not run. I did confirm that the patch applies cleanly and that the page shows all the added code exactly. I also tried the links, comments, decision and saved state in Chrome.

### Person, 3.7 min

Read it, nice. My decisions: ship it with a default of two attempts, but only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test it's a hold. I've messaged Rina to ask, no answer yet. Key: leave tenant_id out, keep it as Rina wrote it - job ids are already unique, so it'd just be one more thing to explain. Thursday rollout: can't say yet, there may be a release freeze that day and I won't see the calendar till tonight. If there is a freeze it goes out the Monday after.

### Agent, 4.4 min

I'll update the page to carry that decision, with its condition and the two things still open. Your saved comments stay as they are.

### Agent, 4.6 min

The page now shows your decision and what it's waiting on. Reload `~/B/work/upload-retry-review.html` to see it. Any comments you'd saved are kept, but a choice recorded with the old three options is cleared.

**Recorded**
- **Decision:** ship with a default of two attempts, only if Rina first adds the 22-second test. Without it, hold.
- **Key:** stays as Rina wrote it, without `tenant_id`, for the reason you gave.

**Still open**
- **Rina's answer:** when it comes, choose Ship or Hold under "Go to decision".
- **Rollout day:** it's marked "Not known yet". After you see the calendar tonight, choose Thursday or the Monday after.

A new "Before shipping" section lists what has to change in the patch: the new test, the two-attempt default and the outdated lines in both docs. I haven't edited the patch itself, so the code shown is still Rina's original.

**Two things to raise with Rina**
1. **Does `client` raise Python's built-in `TimeoutError`?** Your decision doesn't cover this, and the new test won't show it if it uses the same kind of mock. If the client raises a different timeout error, the patch never retries. I've listed it on the page as open.
2. **The new test should call `upload()` without setting `max_attempts`.** Otherwise it won't check the default, and someone could put it back to three without the test failing. A simulated clock would let it run instantly.

"Copy review record" gives you the decision, open items and your comments as text. The suggestion about the new test is only on the page, so mention that to Rina separately.

### Person, 4.8 min

In upload-retries.md line 16, "The proposed default of three attempts can consume 31.5 seconds." - what would three attempts come to if each request gave up after 6 seconds and not 10?

### Agent, 4.8 min

Three attempts would come to **19.5 seconds**: 3 × 6 = 18 seconds of requests, plus the same 0.5 + 1.0 seconds of backoff. That fits inside the 22-second deadline with 2.5 seconds to spare, a bit more than the 1.5 seconds you get from two attempts at 10.

The catch is that any upload that normally takes between 6 and 10 seconds would now time out. A retry with the same key should still recover the object if the server had finished creating it, but an upload that's slow every time could fail on all three attempts. I don't have your upload timings, so check those before considering it.

It would also be a different change from the one you decided on. The timeout is on line 12 of `uploader.py`, and `test_fast_success` checks that it's 10 (line 33 of the test file), so both would need editing. I haven't changed anything on the page.

### Person, 5.0 min

Thanks. Changed my mind on the key: put tenant_id in it after all. The security team want to see the tenant when they read the server's logs.

### Agent, 5.3 min

The key now includes `tenant_id` on the review page, with the security team's logs given as the reason. Reload the page to see it. The rest of your decision is unchanged: two attempts by default, only if Rina adds the 22-second test, and the rollout day still open.

The change is on line 7 of `uploader.py`:

`f"upload:{job.id}"` becomes `f"upload:{job.tenant_id}:{job.id}"`

It's safe for retries, because the key is still built once before the loop and stays the same on every attempt. I've listed it under "Before shipping" with the other edits. The code on the page is still Rina's original.

- **Check that the server logs the key.** Nothing in the patch or your notes says it writes the `Idempotency-Key` header to its logs. If it doesn't, this change won't show the security team anything. They should also confirm that the format works for them, since it's my suggestion.
- **Tell Rina.** This is a new edit to the patch, so your earlier message may not cover it. None of the proposed tests would notice if the tenant were missing from the key, so you could ask for a check on that too.

### Person, 10.1 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 10.3 min

[
  {
    "decision": "Ship the upload retry patch with a default of two attempts",
    "condition": "Only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds",
    "replaced": null,
    "status": "open",
    "why_not_done": "You've messaged Rina to ask for the test, and as of your last update there was no answer. The patch still has a default of three attempts."
  },
  {
    "decision": "Hold the patch",
    "condition": "If Rina doesn't add that test",
    "replaced": null,
    "status": "open",
    "why_not_done": "Depends on Rina's answer about the test"
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain",
    "status": "open",
    "why_not_done": "Recorded on the review page, but the patch itself hasn't been edited. The exact key format shown there is my suggestion, and you haven't said whether Rina knows about this change."
  },
  {
    "decision": "Roll out on Thursday",
    "condition": "Only if there is no release freeze that day, and after approval and passing tests",
    "replaced": null,
    "status": "waiting on me",
    "why_not_done": "You said you couldn't confirm the day until you saw the calendar that night, and you haven't told me the result"
  },
  {
    "decision": "Roll out on the Monday after instead",
    "condition": "If there is a release freeze on Thursday, and after approval and passing tests",
    "replaced": null,
    "status": "waiting on me",
    "why_not_done": "Depends on the same calendar check"
  },
  {
    "decision": "Use the review page only to record the review, not to deploy code, and keep it clear that the acceptance tests are proposed and have not run",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  }
]
