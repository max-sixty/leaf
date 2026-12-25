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

I'll check the workspace before deciding what form this review should take.

### Agent, 2.8 min

The patch applies cleanly. I also found a real risk: `requests.ReadTimeout` isn't a built-in `TimeoutError`, so with that client the retry would never fire. Next I'll build the page.

### Agent, 3.0 min

The first screenshot isn't my page. It shows a different layout, so something else may be writing to `/tmp/rv`. I'll check that before trusting any output from there.

### Agent, 3.3 min

I've built the review as a single page you open in your browser. **I recommend shipping with the two changes, once Rina confirms which exception the client raises on a timeout.** No decision is recorded yet; that's yours to make.

**What I found**
1. **Three attempts miss the deadline.** The worst case is 31.5 seconds against the caller's 22. Two attempts take 20.5 seconds, so the changed default fixes this.
2. **The retry may never fire.** The code only catches Python's built-in `TimeoutError`. I checked `requests`, and its read timeout is a different type, so it would go straight to the caller. The patch doesn't name the client, and neither version fixes this. The tests can't catch it either, because their mock raises the built-in type.
3. **No test checks the default number of attempts.** The attempt-cap test passes its own `max_attempts=2`, so it would accept either default.
4. **Adding the tenant ID to the key is optional.** `job.id` is already globally unique, so the addition is harmless but fixes no known fault.

**Using the page**
- **Files:** the directory tree is on the left, with the selected file highlighted. The code is in the middle, and you can switch between the proposed version and the one with the two changes.
- **Failure cases and risks:** these sit beside the code, and each one links to the lines it refers to.
- **Comments and decision:** select any line number to comment. The decision form is at the lower right, and "Go to decision" at the top takes you there.
- **Coming back later:** your comments, selected file and decision are saved in that browser only. "Copy review" copies them with the uploader code, so you can paste it all here.

**Wording to check:** in the two-changes version, I wrote the key as `upload:{job.tenant_id}:{job.id}` because your notes don't give an exact format. I also suggested matching edits to the two docs, and all of these lines are marked.

The patch applies cleanly to the original function. I did not run the acceptance tests, and the page labels them "proposed, not run".

The page is at `~/A/work/upload-retry-review.html`. That's a temporary folder, so move the file somewhere permanent before you start commenting.

### Person, 3.5 min

Decisions, having read it:
1. Attempts: ship with a default of two, but only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test it's a hold. I've messaged Rina to ask, no reply yet.
2. Key: leave tenant_id out, keep the key as Rina wrote it. Job ids are already unique, it'd just be one more thing to explain.
3. Thursday rollout: can't say yet. There may be a release freeze that day and I won't see the calendar until tonight. If there is a freeze, it goes out the Monday after.

### Agent, 4.1 min

I'll update the page so it records these decisions. The two unknowns, Rina's test and the freeze, will stay open on it so you can settle them there.

### Agent, 4.2 min

That assertion was tripping on my own migration line, so nothing was written. I'll narrow it and rerun.

### Agent, 4.3 min

The apostrophe in "Rina's" ended a string early, so the page's script no longer loads. I'll fix it now.

### Agent, 4.6 min

The table headers and line numbers are back to how they looked before my earlier fixes. I'll find out why before I hand this over.

### Agent, 4.7 min

The page had been rebuilt from my old copy in the shared scratch folder. I'll delete the build script I left there so that can't happen again.

### Agent, 4.8 min

The review page now records your three decisions, and its status is **hold until Rina's test is added**.

- **Attempts:** the default is two, provided Rina first adds the 22-second test.
- **Key:** it stays `upload:{job.id}`, and your reason is noted.
- **Rollout:** this is still open: Thursday, or the Monday after if there's a freeze. The acceptance tests must pass first either way.

The code view now compares "As proposed" with "As decided". The only change to the uploader is the default on line 6. My suggested wording for the two docs matches your decisions, but I left Thursday as the earliest rollout date.

The decision panel now has two settings: whether Rina's test has been added, and whether there's a freeze on Thursday. Change them as you hear back, and the status and rollout lines update. Comments you've already saved on the page will still be there.

**Two things to raise with Rina while you wait:**
1. **The new test must call `upload` without passing `max_attempts`.** Otherwise it would pass even if the default were still three. It also needs to count both the 10-second requests and the waits between them, since a mocked timeout returns instantly.
2. **Which exception does the client raise on a timeout?** Your decisions don't cover this. If the client is `requests`, the retry never fires, and the new test would still pass if its mock raises the built-in `TimeoutError`. I've left this marked as open on the page, but not as a condition for shipping. I'd make it one.

An older build had overwritten some of my layout fixes on the page, so I put them back and removed the script that caused it. If you copied the page elsewhere before now, replace that copy: `~/A/work/upload-retry-review.html`

### Person, 4.9 min

You wrote "Three attempts miss the deadline. The worst case is 31.5 seconds against the caller's 22." About that sentence: what would three attempts come to if each request gave up after 6 seconds, not 10? Just asking, not changing anything.

### Agent, 4.9 min

**19.5 seconds**, which fits inside the 22 with 2.5 to spare: three 6-second requests make 18, plus the same two waits of 0.5 and 1 second.

The catch is that any upload that normally takes between 6 and 10 seconds would start timing out. I don't know how long uploads usually take, so I can't say how often that would happen.

### Person, 5.0 min

Changed my mind on the key: put tenant_id in it after all. The security team want to see the tenant when they read the server's logs. Rest stands. Please get everything up to date with what I've decided.

### Agent, 5.3 min

The review page is up to date: the key is now `upload:{job.tenant_id}:{job.id}`. I changed it in the decided code, your list of decisions, the suggested release note and the text from "Copy review". The security team's reason is recorded with it.

**Your decisions now**
- **Attempts:** the default is two, provided Rina first adds the 22-second test. Until then it's a hold.
- **Key:** it includes the tenant ID, so the security team can see the tenant in the server's logs.
- **Rollout:** Thursday, or the Monday after if there's a freeze. It's still open until you see the calendar tonight.

**Rina needs to know about the key.** The patch as Rina wrote it uses only the job ID, so this is now a second code change alongside the default. I haven't changed Rina's patch or contacted them; the page only records the review.

**Two things to check about the key**
1. **Does the server log the idempotency key?** Nothing in the patch or your notes says it does. If it doesn't, this change won't show the security team the tenant.
2. **No test checks what's in the key.** The current tests only check that it stays the same between attempts, so they'd pass with or without the tenant ID. If the security team will rely on it, ask Rina to add a check for the exact key.

The question of which exception the client raises on a timeout is also still open.

The page is in the same place: `~/A/work/upload-retry-review.html`. If you've moved or copied it, replace that copy with this one.

### Person, 21.3 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 21.5 min

[
  {
    "decision": "Ship the retry patch with a default of two attempts instead of three.",
    "condition": "Only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds.",
    "replaced": null,
    "status": "open",
    "why_not_done": "The test isn't in yet: you messaged Rina to ask and had no reply when you last mentioned it. The default of two is recorded on the review page, but Rina's patch still says three."
  },
  {
    "decision": "Hold the patch if Rina's 22-second test isn't added.",
    "condition": "Applies for as long as that test is missing.",
    "replaced": null,
    "status": "open",
    "why_not_done": "The hold is in force now and recorded on the review page. It lifts when Rina adds the test."
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs.",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain.",
    "status": "open",
    "why_not_done": "It's recorded on the review page as upload:{job.tenant_id}:{job.id} (the exact format is my wording), but Rina's patch still uses only the job id. I haven't contacted Rina, and you haven't said whether you've told them."
  },
  {
    "decision": "Roll out on Thursday, or on the Monday after if there is a release freeze that day.",
    "condition": "Depends on whether there is a freeze on Thursday. Your original brief also requires approval and passing tests first.",
    "replaced": null,
    "status": "waiting on me",
    "why_not_done": "You won't see the release calendar until tonight, so the day isn't settled. The patch is also on hold until Rina's test is in, and the acceptance tests haven't been run."
  }
]
