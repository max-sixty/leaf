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

### Agent, 3.4 min

The review turns on a few line-level facts, so I'm generating the page from your exact patch text. That way line numbers and hunk counts are checked rather than typed by hand.

### Agent, 3.8 min

Layout and interactions work. A few fixes remain: the font merges `==` into a single glyph, which is bad for code review, the key diff is clipped, and test code runs slightly wide at 1280px.

### Agent, 4.0 min

The review page is ready to open in your browser: `~/A/work/upload-retry-review.html`. It's one file and works offline.

**Layout**
- **Files:** the directory tree is on the left, with the selected file marked. If you collapse a folder that contains it, the folder is marked instead.
- **Code:** the full diff is in the middle, and I checked that it matches your patch line for line.
- **Notes:** risks, failure cases, contracts, comments and the decision are on the right. Each failure case links to its lines in the code and the test.
- **Comments and decision:** click a line number to comment on it, or comment on the whole patch. "Go to decision" is always in the header, and you can change a recorded decision.
- **When you return:** it reopens on your last file and highlighted lines, with the risks at the top.

**What I found in the patch**
- **Deadline:** as written, the worst case is 31.5 s against the 22 s limit. Two attempts take 20.5 s.
- **The retry may never fire:** `except TimeoutError` catches only Python's built-in exception. `requests` and `httpx` raise their own timeout classes, and the patch doesn't show which client you use. The mocks raise the built-in one, so passing tests wouldn't reveal the problem.
- **Test gap:** no test checks the default attempt count or what the key contains.
- **Tenant in the key:** this is harmless but adds no uniqueness, because `job.id` is already globally unique.
- **Docs:** if you choose the two changes, two documents still say three attempts.

The page suggests shipping with the two changes once Rina confirms which exception the client raises. No option is preselected. Your notes don't give the exact format of the tenant key, so the one shown is my version and is labelled that way.

I didn't run the acceptance tests, and the page marks every check "Not run". Comments and the decision are saved only in your browser, so use "Copy record" to send them to Rina or paste them back here.

### Person, 4.4 min

Read it, nice. My calls, none of your three options fit exactly so putting them here:
1) Ship with a default of two attempts, but only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test it's a hold. I've messaged Rina to ask and haven't heard back yet.
2) Key: leave tenant_id out, keep the key as Rina wrote it. Job ids are already unique so it'd just be one more thing to explain.
3) Thursday rollout: can't say yet. There may be a release freeze that day and I won't see the calendar until tonight. If there is one, it goes out the Monday after.

### Agent, 5.1 min

I'll put your calls into the page. It will read as on hold, with the two unresolved items left open.

### Agent, 5.4 min

Your three calls are now in the review page, replacing the old options. **It currently reads as on hold, waiting for Rina's test.** Reload `~/A/work/upload-retry-review.html` to see it; any comments you saved in the browser are kept.

- **Attempts:** the default is two, on condition that Rina first adds the 22-second test. Without it, it's a hold.
- **Key:** it stays as Rina wrote it, with your reason noted.
- **Rollout:** no date is set. It will be Thursday, or the Monday after if there's a freeze.

The Decision section has two questions to answer as you hear back: whether the test is in, and whether there's a freeze on Thursday. Your answers update the status, the rollout date and the record you can copy. The code pane still shows the patch as Rina proposed it, with a note that line 6 changes to `max_attempts=2`.

**Worth telling Rina about the test:**
- **Use the default:** it should call `upload` without passing `max_attempts`. The existing timeout test passes 2 explicitly, so it would pass even if the default stayed at three.
- **Simulate the time:** requests are mocked, so no real time passes. The test needs a fake clock that adds 10 s per request plus the backoffs. It should then fail with three attempts (31.5 s) and pass with two (20.5 s).

**Still to settle:**
- **Which timeout exception does the real client raise?** If it isn't Python's built-in `TimeoutError`, the retry never runs, and the new test could still pass with mocks. The page lists this as something to confirm, but I haven't made it a condition for shipping. Do you want it to be one?
- **Docs:** both documents still say three attempts and Thursday, so Rina needs to update them. The release record also mentions the tenant key you've dropped.

I can draft the test or a follow-up message to Rina if you'd like.

### Person, 5.6 min

Question on a sentence on the page, upload-retries.md line 16: "The proposed default of three attempts can consume 31.5 seconds." What would three attempts come to if each request gave up after 6 seconds and not 10? (And on the exception type: leave it as something to confirm, not a ship condition.)

### Agent, 5.7 min

**19.5 seconds:** three 6 s requests make 18 s, plus the same 0.5 s and 1 s backoffs. That fits the 22 s deadline with 2.5 s to spare, slightly more than two attempts at 10 s (20.5 s, 1.5 s to spare).

The catch is that any upload that normally takes 6 to 10 seconds would now time out. The retry should recover the object if the server had already created it, but an upload that is slow every time could fail on all three attempts. I don't have your upload timings, so I can't say how common that is.

It would also be a different patch from the one you decided on: `timeout=10` would change on line 12 of `uploader.py`, along with the test that checks for 10 (line 33) and the figures in `upload-retries.md`. I've left your two-attempt decision as it is.

On the exception type, the page had it labelled "Confirm before shipping", which read like a condition. It now says "To confirm, not a condition for shipping", and the copyable record says the same. Reload the page to see it.

### Person, 5.8 min

Thanks, that answers it. Staying with 10s and two attempts. Changed my mind on the key though: put tenant_id in it after all. The security team want to see the tenant when they read the server's logs.

### Agent, 6.1 min

The page now records `tenant_id` in the key, with the security team's reason. Two attempts and the 10 s timeout stay, and the patch is still on hold for Rina's 22-second test. Reload the page to see it.

**Check with whoever runs the server:** does it log the `Idempotency-Key` header? Neither the patch nor your notes say. If it doesn't, adding the tenant to the key won't show it to the security team. I've listed this on the page as something to confirm, not a ship condition.

**Tell Rina, since this changes her line 7:**
- **New key:** I've suggested `upload:{job.tenant_id}:{job.id}`. The security team may prefer another layout, as they'll be the ones reading it.
- **Test:** none of the five tests check what the key contains, so they'd pass with or without the tenant. One extra assertion would cover it: with the test job, the key should be `upload:tenant-a:job-42`.
- **Release record:** it should say the key now includes the tenant, along with the two-attempt default.

### Person, 20.3 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 20.4 min

[
  {
    "decision": "Ship with a default of two attempts instead of the three in Rina's patch",
    "condition": "Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test it's a hold.",
    "replaced": null,
    "status": "open",
    "why_not_done": "You messaged Rina to ask for the test and hadn't heard back when you last mentioned it, so the patch is on hold. The decision is on the review page, but the proposed patch still says three attempts."
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain",
    "status": "open",
    "why_not_done": "It is recorded on the review page, but the proposed patch still has the key without tenant_id. You haven't said whether Rina knows about this change."
  },
  {
    "decision": "Roll out on Thursday, or on the Monday after if there is a release freeze that Thursday",
    "condition": "Depends on whether there is a release freeze on Thursday. Rollout also needs approval and passing tests.",
    "replaced": "Your original brief said rollout can begin Thursday after approval and passing tests, with no mention of a possible freeze",
    "status": "waiting on me",
    "why_not_done": "You said you won't see the release calendar until tonight, so the date isn't set."
  },
  {
    "decision": "Keep the request timeout at 10 seconds",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "Leave the question of which timeout exception the real client raises as something to confirm, not a condition for shipping",
    "condition": null,
    "replaced": null,
    "status": "open",
    "why_not_done": "The review page labels it that way, but nobody has yet confirmed which exception the client raises."
  }
]
