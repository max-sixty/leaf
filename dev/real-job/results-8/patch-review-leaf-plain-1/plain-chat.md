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

### Agent, 3.5 min

The page needs the patch text exactly as you sent it. I'll embed the raw diff, render from that, and check the result against its hunk counts.

### Agent, 3.7 min

The page works end to end. One fix: at mid-size window widths the file tree takes too much height, so I'll lay its top-level folders side by side.

### Agent, 3.8 min

I've built the review page as a single HTML file you can open in your browser. I tried it in Chrome, including commenting, recording a decision and reloading. I did not run the acceptance tests, and the page says "Tests not run" in its header.

**Using the page**
- **Files:** the directory tree is on the left with the open file highlighted, and you can also step through with Previous and Next.
- **Code:** `uploader.py` switches between "As written" and "With the two changes", so you can read both versions you might ship.
- **Notes:** risks, failure cases and the contract sit beside the code. Their links open the exact lines in the code or tests.
- **Comments and decision:** select a line number to comment on it. The button at the top right always takes you to the three options and an overall comment, and you can change a recorded decision.

**What I found in the patch**
1. **Three attempts miss the deadline.** The worst case is 31.5 seconds against the caller's 22. Two attempts take 20.5 seconds.
2. **The retry may never happen.** The patch doesn't show which HTTP client is used. `requests` and `httpx` raise their own timeout errors, which `except TimeoutError` doesn't catch. The tests can't show this because their fake client raises the built-in error, so ask Rina.
3. **No test checks the default attempt count.** The cap test sets `max_attempts=2` itself, so it wouldn't notice a default of three.
4. **Adding `tenant_id` to the key is harmless but not needed,** because `job.id` is already globally unique.

I marked "Ship with the two changes" as the suggested option, once the timeout question is answered. Nothing is preselected. If you choose it, both documents need updating because they still describe three attempts.

Your comments, decision and place on the page are saved only in the browser you use. "Copy review as text" gives you a version to send to Rina or paste back here.

The page is at `~/B/work/upload-retry-review.html`. That's a temporary folder, so move the file somewhere permanent before you start commenting, because saved comments may not follow it to a new location.

### Person, 4.0 min

Read it, thanks. None of the three options fits exactly, so here's where I am: 1) Ship with a default of two attempts, but only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test it's a hold. I've messaged Rina to ask, no reply yet. 2) Key: leave tenant_id out, keep it as Rina wrote it. Job ids are already unique so it'd just be one more thing to explain. 3) Thursday rollout: can't say yet. There may be a release freeze that day and I won't see the calendar until tonight. If there is one, it goes out the Monday after.

### Agent, 5.0 min

I've updated the review page to match where you are, and nothing is recorded as final. Reload it to see the changes. Any line comments you've already made in that browser will still be there.

- **Decision:** there are now two options, "Ship with two attempts, key unchanged" and "Hold". You can't record the ship option until you've marked Rina's test as added.
- **Status:** a new "Where this stands" section comes first in the notes. It has one dropdown for Rina's test, set to "Asked, no reply yet", and one for the rollout day, set to "Calendar not checked yet". The line under the page title follows both.
- **Key:** `tenant_id` is marked as settled and left out. The code switch now compares the patch as written with a version where only the default changes to two.
- **Rollout:** it's undecided until you've seen the calendar. The choices are Thursday, or the Monday after if there's a freeze.

**Worth telling Rina while your message is still open**
1. **The new test should use the default attempt count.** If it passes `max_attempts=2` itself, as the current cap test does, it would still pass with a default of three.
2. **It should add up the request timeouts and sleeps.** The fake client fails instantly, so timing the run would always come in under 22 seconds and prove nothing.
3. **Which HTTP client does this use, and does it raise Python's built-in `TimeoutError`?** You didn't mention this one, so I left it as an open risk and not a condition for shipping. If the client raises its own timeout error, the retry never happens, and the new test could still pass.

If this ships, the operations guide and release record need to say two attempts. The release record also needs the final key and rollout day.

### Person, 5.2 min

On the page, under the deadline risk, it says the default of three runs for 31.5 seconds if every attempt times out. What would three attempts come to if each request gave up after 6 seconds and not 10?

### Agent, 5.2 min

Three attempts would come to **19.5 seconds**: 3 × 6 seconds of requests, plus the same 0.5 and 1 second backoffs. That's inside the 22-second deadline with 2.5 seconds to spare, slightly more room than two attempts at 10 seconds (20.5 seconds, 1.5 to spare).

The catch is that any upload that normally takes between 6 and 10 seconds would start timing out, even though it succeeds today. The stable key means a retry could still recover an object the server had already created, but if uploads are often that slow, you'd see more retries and possibly more failures. I don't have your upload timings, so Rina would need to check how many run past 6 seconds.

It would also be a new change to the patch, since both versions you reviewed keep the 10-second timeout. The fast-success test would need updating too, because it checks for `timeout=10`. I haven't changed the page.

### Person, 5.3 min

Changed my mind on the key: put tenant_id in it after all. The security team want to see the tenant when they read the server's logs. Everything else stands. I'm out for the afternoon, please get it all up to date.

### Agent, 5.7 min

The review page is up to date: `tenant_id` is now in the key, with the security team's reason beside it. I tested the changes in Chrome; Rina's acceptance tests still haven't been run.

**What changed on the page**
- **Key:** it's now `upload:{job.tenant_id}:{job.id}` in the status, risks, contract and copied review text.
- **Code:** the switch now reads "As written" and "With both changes", with both changed lines marked.
- **Decision:** the options are now "Ship with two attempts and tenant_id in the key" and "Hold".

**What stands**
- The default is two attempts, and it ships only if Rina adds the deadline test. Without that test it's a hold.
- Rollout is Thursday, or the Monday after if there's a freeze.
- No final decision is recorded. When you reload, your comments, dropdown settings and any recorded hold are kept. If you had already chosen the ship option, you'll need to choose it again, because it now means something different.

**For when you're back**
1. **Tell Rina about the key.** I haven't contacted Rina, and the patch still has the key without `tenant_id`. You could send this: "We'd also like tenant_id in the idempotency key: `upload:{job.tenant_id}:{job.id}`. Security want to see the tenant in the server's logs. Could you add a check for the exact key too?" The current tests would pass even if `tenant_id` were left out.
2. **Check that the server logs the idempotency key.** Nothing in the patch or your notes says it does. If it doesn't, this change won't show security the tenant. I noted that on the page, but didn't make it a condition for shipping.
3. **Check the release calendar tonight,** then set the rollout day on the page.

Whether the client raises the built-in `TimeoutError` is also still an open question for Rina.

The page is in the same place: `~/B/work/upload-retry-review.html`

### Person, 10.3 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 10.5 min

[
  {
    "decision": "Ship with a default of two attempts, not the three in the patch",
    "condition": "Only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds",
    "replaced": null,
    "status": "open",
    "why_not_done": "You've asked Rina for the test, but had no reply when you last mentioned it. The patch itself still defaults to three; only the review page shows two."
  },
  {
    "decision": "Hold the patch",
    "condition": "If Rina doesn't add that test",
    "replaced": null,
    "status": "open",
    "why_not_done": "Depends on Rina's reply. No hold has been recorded that I know of."
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain",
    "status": "waiting on me",
    "why_not_done": "The review page is updated, but the patch still has the old key. I haven't contacted Rina, and you haven't said that you've passed this change on."
  },
  {
    "decision": "Roll out on Thursday",
    "condition": "No release freeze that day, plus approval and passing tests",
    "replaced": null,
    "status": "waiting on me",
    "why_not_done": "You can't see the release calendar until tonight. Approval is also not given yet, and the tests have not been run."
  },
  {
    "decision": "Roll out the Monday after instead",
    "condition": "If there is a release freeze on Thursday; approval and passing tests are still needed",
    "replaced": null,
    "status": "waiting on me",
    "why_not_done": "Depends on the same calendar check tonight."
  },
  {
    "decision": "Comment first, then make the final call on the patch yourself",
    "condition": "Shipping depends on Rina's test; without it, the call is a hold",
    "replaced": null,
    "status": "waiting on me",
    "why_not_done": "You've given your comments, but not a final call. Shipping can't be chosen until Rina's test is in."
  },
  {
    "decision": "The review page only records the review and does not deploy code, and it must keep clear that the tests are proposed and have not been run",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "Bring the review page up to date with the tenant_id change and leave everything else as it stood",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  }
]
