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

### Agent, 0.0 min

I'll check the workspace and load the design guidance first.

### Agent, 3.7 min

I've built the review page as a single HTML file that works offline: `~/B/work/upload-retry-review.html`. I tested file switching, commenting, reloading and recording a decision in Chrome. I didn't run the acceptance tests, and the page marks every check "Not run".

**How it's laid out**
- **Files (left):** the folder tree, with the selected file highlighted and a comment count on each file.
- **Code (middle):** the full patch. Click a line number to comment on that line.
- **Review notes (right):** risks, checks, contract, comments and decision. Each risk and check links to the lines it's about.
- **Decision:** the button at the top right takes you to your three options. Nothing is preselected, and you can change a recorded decision.

**Points to weigh before you decide**
1. **As written, it misses the deadline.** The third attempt starts at 21.5 s, half a second before the caller's 22 s run out. Two attempts finish by 20.5 s.
2. **The retry may never run; this wasn't in your notes.** The patch catches Python's built-in `TimeoutError`, but `requests` and `httpx` raise their own timeout types. The proposed tests wouldn't show this, because their mock raises `TimeoutError` itself. Ask Rina which client this uses; it affects both ship options.
3. **No test checks the default number of attempts.** The tests can't tell a default of three from a default of two.
4. **Adding `tenant_id` to the key is optional.** `job.id` is already globally unique, so the change is harmless but not needed.

Your notes don't give the exact key format for the two-change version, so I wrote it as `upload:{job.tenant_id}:{job.id}`. The page says that format is my wording. Choosing that option also means updating both docs, which still describe three attempts.

Your comments, decision and place in the code are saved only in the browser you use. To share the review with Rina, use **Copy review**, which appears once you record a decision; before that, the button is **Copy comments**.

### Person, 4.1 min

Read it. My calls: 1) two attempts as the default, but only if Rina first adds a test that a call timing out on every attempt still ends inside the 22 seconds. No test = hold. I've messaged Rina to ask, no reply yet. 2) key: leave tenant_id out, keep it as Rina wrote it, job ids are already unique so it'd just be one more thing to explain. 3) Thursday rollout: can't say yet, there may be a release freeze that day and I won't see the calendar until tonight. If there is one it goes out the Monday after.

### Agent, 4.7 min

Your calls don't fit any of the three options on the page, so I'm updating it to match: one change instead of two, shipping only once the test is in, and the rollout day left open.

### Agent, 5.0 min

That crash came from my `head` closing the output pipe, not from the page. I'll rerun it in full.

### Agent, 5.2 min

I've put your calls on the review page and left the final decision unrecorded, since it depends on Rina's test. Reload `~/B/work/upload-retry-review.html` to see it. Comments you saved in that browser are kept. If you'd already recorded either of the old ship options, that's cleared because those options are gone.

**How your calls show up**
1. **Two attempts:** marked as decided, on condition of the test. The final options are now **Ship with two attempts** or **Hold**. You can't record the ship option until you tick "Rina has added the deadline test". That test is also on the checks list as "Not written".
2. **Key:** marked as decided and left as Rina wrote it, without `tenant_id`.
3. **Rollout:** still open. When you've seen the calendar tonight, answer the freeze question in the Decision section. The page then shows Thursday or the Monday after.

The code shown is still Rina's original patch with three attempts. The change to two is listed as a step for after approval, along with updating both docs.

**Two things to add to your message to Rina**
- **The new test should call `upload` without passing `max_attempts`.** The existing timeout test sets it to 2 itself, so a new one written the same way would pass even if the default stayed at three. It also needs to count 10 seconds for each simulated timeout plus the backoff, because mocked calls return instantly.
- **Which HTTP client does this use, and does it raise Python's built-in `TimeoutError`?** You didn't mention this one, so it's still open on the page. If it's plain `requests` or `httpx`, the retry never runs, and the new test could still pass because it simulates the timeout. I'd get this answered before you ship.

### Person, 5.4 min

upload-retries.md line 16 says "The proposed default of three attempts can consume 31.5 seconds." What would three attempts come to if each request gave up after 6 seconds, not 10?

### Agent, 5.5 min

**19.5 seconds**: three 6-second requests (18 s) plus the same two backoffs (0.5 s + 1 s). That's inside the 22-second deadline with 2.5 s to spare, slightly more than the 1.5 s you get with two attempts at 10 seconds.

The catch is that any upload taking between 6 and 10 seconds to respond succeeds today but would time out at 6. If uploads are regularly that slow, all three attempts could time out and the caller would get an error, even though the server may have created the object. Before considering it, ask Rina how long slow uploads actually take.

It would also be a different change from the one you settled on, since your notes keep the timeout at 10 seconds. I haven't changed the page.

### Person, 5.6 min

Changed my mind on the key: put tenant_id in it after all. Security want to see the tenant when they read the server's logs.

### Agent, 6.4 min

The review page now has `tenant_id` in the key, with security's reason next to it. The ship option is now **Ship with two attempts and the tenant key**, and it shows both code changes. Reload `~/B/work/upload-retry-review.html` to see it.

- **Your saved review:** comments, the freeze answer and the test tick are kept. If you'd already recorded the previous ship decision, it's cleared, because it was for the old key.
- **Still open:** Rina's deadline test, which you need before shipping, and the Thursday freeze.

**To settle before you ship**
- **Does the server log the idempotency key?** Nothing in the patch or your notes says it does. If it doesn't, this change won't show security the tenant. Ask whoever runs the server.
- **Is `upload:{job.tenant_id}:{job.id}` the format security want?** That wording is still mine. It's easiest to agree on it before release, because changing the key later means a retry that crosses the change could create a duplicate object.
- **Rina needs to know about the key change.** If your message only covered the test, add this. No proposed test checks that the tenant is in the key, so ask for a one-line check of that too.

### Person, 10.8 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 11.0 min

[
  {
    "decision": "Make two attempts the default instead of the three in Rina's patch.",
    "condition": "Only if Rina first adds a test showing that a call timing out on every attempt still ends inside the 22 seconds. No test means hold.",
    "replaced": null,
    "status": "open",
    "why_not_done": "Rina's test isn't in yet. The decision is on the review page, but the patch still says three attempts and both docs still describe three."
  },
  {
    "decision": "Ask Rina to add the 22-second deadline test.",
    "condition": null,
    "replaced": null,
    "status": "open",
    "why_not_done": "You messaged Rina, but had no reply when you last told me."
  },
  {
    "decision": "Put tenant_id in the idempotency key, because security want to see the tenant when they read the server's logs.",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would be one more thing to explain.",
    "status": "open",
    "why_not_done": "The decision is on the review page, but the patch still has Rina's original key. You haven't said whether Rina knows about this change."
  },
  {
    "decision": "Roll out on Thursday, or on the Monday after if there is a release freeze that Thursday.",
    "condition": "Depends on the release calendar, which you will see tonight. Your original brief also requires approval and passing tests first.",
    "replaced": "Your original brief said the rollout can begin Thursday after approval and passing tests, with no mention of a freeze.",
    "status": "waiting on me",
    "why_not_done": "You haven't seen the calendar yet, so the day isn't settled."
  },
  {
    "decision": "Make the final call yourself, to ship or hold, after commenting.",
    "condition": "Shipping needs Rina's deadline test first. Without it, the answer is hold.",
    "replaced": null,
    "status": "waiting on me",
    "why_not_done": "You haven't told me a final call, and I can't see what is saved in your browser. Shipping can't be chosen until Rina's test is in."
  },
  {
    "decision": "The review page only records the review and does not deploy code.",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "Keep it clear on the page that the acceptance tests are proposed and have not been run.",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  }
]
