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

### Agent, 2.1 min

The page is built and passes its automated check. I'm now looking at the captures and trying the file navigation before I send you the link.

### Agent, 3.4 min

The `code` rule in my stylesheet was shrinking the diff text, so I'm scoping it to prose. I'm also giving the browser test short timeouts so a wrong selector fails quickly.

### Agent, 3.7 min

Tree clicks, arrow keys, note links and the decision control all work, and the selected file stays in sync. Checking how it looks.

### Agent, 4.2 min

The review page is ready: http://127.0.0.1:33055/…/?t=…

Pick a file in the directory tree and its code opens beside the review notes. The ship, change or hold choice stays pinned below the notes. You can comment on any code line or passage first; the choice stays open until you pick.

I'd ship with the two changes, because three timed-out attempts overrun the caller's 22-second deadline and two don't. Only the two-attempt default is needed. `job.id` is already globally unique, so adding the tenant to the key is harmless but optional.

I also found two things to settle before rollout:
- **Timeout type:** the patch catches only Python's built-in `TimeoutError`. If the real client is `requests` or `httpx` and doesn't translate its own timeouts, the retry never happens. The mocked tests wouldn't show that, so Rina should confirm.
- **Default cap:** the tests pass whether the default is two or three attempts, so one more is needed to check it.

I haven't run the acceptance tests, and the page marks them "Proposed, not run".

### Agent, 6.2 min

The page now shows your decision. I'm shortening the answer labels to one line each so the notes get more room.

### Agent, 6.3 min

The page now records your decision as a hold until Rina's test is in, then ship: http://127.0.0.1:33055/…/?t=…

It has the two-attempt default, the key as Rina wrote it, and rollout on Thursday or the Monday after. Two short questions replace the old options, for when you know: whether Rina has added the test, and whether Thursday is in a freeze.

Two things to pass on to Rina:
- **The existing timeout test doesn't meet your condition.** It sets its own limit of two attempts and never adds up the time. The page lists what the new test has to show.
- **Which timeout does the real client raise?** If it isn't Python's own `TimeoutError`, the retry never runs, and the mocked tests wouldn't show it.

The patch on the page is still Rina's original, with your one-line change shown beside it. The operations guide and release record still say three attempts and Thursday, so they need updating before release. No tests have been run.

### Agent, 7.1 min

Three attempts at 6 seconds each come to 19.5 s, including the two backoffs, so they'd fit the 22 s deadline with 2.5 s to spare. The catch is that uploads taking 6 to 10 s succeed today and would start timing out.

I replied in your comment thread with the details: http://127.0.0.1:33055/…/?t=…. Your two-attempt decision is unchanged. The page still has three questions for you: whether Rina has added the test, whether Thursday is in a freeze, and which timeout the real client raises.

### Agent, 8.0 min

The page states the log benefit as certain, but it depends on the server logging the key. I'm correcting that line and trying the changed uploader on a lost response and a full timeout.

### Agent, 8.2 min

The key now includes the tenant, as `upload:{job.tenant_id}:{job.id}`, and the page gives the security team's reason: http://127.0.0.1:33055/…/?t=…

I tried the changed uploader against a simulated client. Both attempts sent the same key, a lost response was recovered, and a full timeout ended at 20.5 s. That was my own quick check; the proposed acceptance tests still haven't been run.

- **Check the logs:** the tenant only shows up if the server logs the `Idempotency-Key` header, and I can't tell whether it does. I've added that as a question on the page for you to check with whoever runs the server.
- **Tell Rina:** the patch still uses `job.id` alone, so they need to change the key as well as the default and add the deadline test. None of the proposed tests checks for the tenant in the key. I'd add one, but I haven't made it a condition of shipping.

It's still a hold until the deadline test is in. The page's other open questions are that test, the Thursday freeze and which timeout the real client raises.

### Person, 20.8 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 21.0 min

[
  {
    "decision": "Ship the upload retry patch with changes, not as any of the three original options. Until the condition is met, it is a hold.",
    "condition": "Rina first adds a test that a call timing out on every attempt still ends inside the 22 s. Without that test it's a hold.",
    "replaced": null,
    "status": "open",
    "why_not_done": "You've messaged Rina to ask for the test, and you hadn't had a reply when you last mentioned it. The test isn't in the patch, so it is currently a hold."
  },
  {
    "decision": "Make the default two attempts instead of three.",
    "condition": null,
    "replaced": null,
    "status": "open",
    "why_not_done": "It's recorded on the review page, with the code change shown, but Rina's patch still defaults to three. The operations guide and release record still say three too."
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs.",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it's one more thing to explain.",
    "status": "open",
    "why_not_done": "It's recorded on the review page, with the code change shown, but Rina's patch still uses job.id alone, and I haven't seen that Rina has been told. It's also unconfirmed that the server logs the key, which the security team's reason depends on."
  },
  {
    "decision": "Roll out on Thursday, or the Monday after if there is a release freeze that Thursday.",
    "condition": "Which day depends on whether there is a freeze. Either way, your original brief requires approval and passing tests first.",
    "replaced": "The rollout can begin Thursday after approval and passing tests, with no mention of a possible freeze.",
    "status": "waiting on me",
    "why_not_done": "You said you won't see the release calendar until tonight. The deadline test is also missing, and the acceptance tests haven't been run."
  },
  {
    "decision": "This review only records the decision; it does not deploy code.",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  },
  {
    "decision": "Keep it clear that the tests are proposed acceptance checks, not a claim that they have run.",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  }
]
