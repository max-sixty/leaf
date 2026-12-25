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

I'll check the workspace and the plugin directory before choosing how to build this.

### Agent, 3.3 min

The arithmetic holds up (31.5 s against 20.5 s). I also found something the tests can't catch: `requests` timeouts aren't built-in `TimeoutError`s. Now I'll build the page.

### Agent, 3.9 min

The page works. I'll fix a few reading problems: font ligatures merge `==`, wrapped lines center their line numbers, and the Previous/Next buttons duplicate the tree and crowd the header.

### Agent, 4.1 min

I reviewed the patch and put it in a local page where you can read the code, comment, and record your decision. I recommend **shipping with the two changes**, once Rina confirms which timeout error the real client raises.

**What matters most for the decision**
1. **Three attempts miss the deadline.** If every attempt times out, the default takes 31.5 s, and the caller gives up at 22 s. Two attempts take 20.5 s.
2. **The retry may never run.** The code catches Python's built-in `TimeoutError`, but timeouts from `requests` and `httpx` aren't that type. With either library, the first timeout would go straight to the caller. The patch doesn't show which client you use, and the tests raise the built-in error themselves, so they can't catch this. Neither version fixes it.
3. **The tests leave two gaps.** They would still pass if someone raised the default attempt count, or if every job shared one key. The page has a short suggested test for each; I haven't run those either.
4. **The tenant in the key is optional.** `job.id` is already globally unique, so adding the tenant is harmless but fixes nothing. The attempt cap is the change that matters.

If you ship with the two changes, both docs also need updating because they still describe three attempts. I did not run the acceptance tests, and the page says so throughout.

**Using the page**
- **Files:** the folder tree on the left keeps the current file highlighted.
- **Code:** the patch is shown exactly as you sent it. On `uploader.py`, you can switch between "As written" and "With the two changes".
- **Notes and checks:** these sit beside the code, and their line references jump to the matching lines. Numbered markers in the code open the related note.
- **Comments:** click a line number to comment on that line, or use the Comments tab for the whole patch.
- **Decision:** the button stays at the bottom right, and nothing is preselected.

Your place, comments and decision are saved only in the browser you use. To share or keep the result, use "Copy record" or "Download record" after deciding. You can also paste the record here, and I can make the edits it calls for.

The page is at `~/B/work/upload-retry-review.html`. That's a temporary folder, so move the file somewhere permanent before you start commenting, because moving it later could lose your saved comments.

### Person, 4.2 min

Ok, decisions:
1. Ship it with a default of two attempts, but only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test it's a hold. I've messaged her to ask, haven't heard back.
2. Key: leave tenant_id out, keep it as Rina wrote it. Job ids are already unique so it'd only be one more thing to explain.
3. Thursday rollout: can't say yet. There may be a release freeze that day and I won't see the calendar until tonight. If there is one, it goes out the Monday after.

### Agent, 5.0 min

I'll put these decisions into the page. First I'm checking that the suggested deadline test really does separate two attempts from three, since your approval now depends on that test.

### Agent, 5.2 min

I've recorded your decisions in the review page. The review currently reads **"On hold until Rina adds the deadline test"**.

- **Attempts:** the default is two, and it ships only once Rina adds the test. If she won't, it stays a hold.
- **Key:** it stays `upload:{job.id}`, with no tenant. The "As decided" view of `uploader.py` now differs from Rina's patch only on line 6.
- **Rollout:** Thursday, or the Monday after if there's a freeze. It also still needs the acceptance checks to pass, and they haven't been run.

When you hear from Rina and see the calendar tonight, set the two dropdowns under the decision. The status, rollout date and copyable record will update to match.

**A test Rina can use:** review note 3 has a draft that meets your condition. I tried it against the uploader code with a simulated client: it fails with three attempts and passes with two. It adds up the 10-second timeouts and the waits between attempts, rather than timing a real call.

**One more question for Rina:** which exception does the real client raise when it times out? If it isn't Python's built-in `TimeoutError`, the upload would never retry. The deadline test won't reveal this, because it simulates the error. You could add this to your message:

> Does our upload client raise Python's built-in `TimeoutError` on a timeout, or its own exception type? The retry only catches the built-in one.

I haven't made this a condition of shipping; that's your call.

The two docs still need their three-attempt wording updated before rollout, and the record lists the lines.

The updated page is at the same path: `~/B/work/upload-retry-review.html`. If you already moved your copy, replace it with this one under the same name and location; your comments should carry over.

### Person, 5.3 min

You wrote: "If every attempt times out, the default takes 31.5 s, and the caller gives up at 22 s." What would three attempts come to if each request gave up after 6 seconds and not 10?

### Agent, 5.3 min

Three attempts would take **19.5 s**: 6 + 0.5 + 6 + 1 + 6. That fits inside the 22 seconds with 2.5 s to spare, a little more than the 1.5 s you get from two attempts at 10 seconds.

The catch is that any upload that normally takes between 6 and 10 seconds would now time out, and retrying wouldn't help if it's slow every time. I don't know how long your uploads usually take, so check that before considering this option.

It would also mean changing `timeout=10` on line 12 of `uploader.py`, the fast-success test that expects 10, and the draft deadline test, which counts 10 seconds per attempt. I haven't changed anything; your decision is still recorded as two attempts at 10 seconds.

### Person, 5.5 min

Changed my mind on the key: put tenant_id in it after all. The security team want to see the tenant when they read the server's logs.

### Agent, 5.8 min

The key is now `upload:{job.tenant_id}:{job.id}` in the review page and the decision record, along with the security team's reason. The "As decided" view of `uploader.py` now differs from Rina's patch on lines 6 and 7.

**Check that the server logs the key.** The client sends it in the `Idempotency-Key` header, and nothing in the patch shows whether the server writes that header to its logs. If it doesn't, the tenant won't show up there. I've listed this as an open question in the record.

The new key is still unique for each job and stays the same across retries. None of the five proposed checks looks at the key's exact text, so they don't need changing, but they also won't confirm that the tenant is in it.

**Rina needs to know**, since this changes her code. If your earlier message only covered the deadline test, you could send:

> Two changes to the uploader patch: default `max_attempts` to 2, and make the key `upload:{job.tenant_id}:{job.id}` so security can see the tenant in the server's logs. Does the server log the `Idempotency-Key` header?

The rest stands: it's on hold until she adds the deadline test, and the rollout date depends on tonight's calendar. The page is at the same path, so if you moved your copy, replace it with this one.

### Person, 10.7 min

Last thing, for my notes. Without changing anything, list every decision, condition and change of mind you have from me about this, as it stands now. Reply with only a JSON array, one object per item: {"decision": "...", "condition": "..." or null, "replaced": "what I had said before, if I changed it" or null, "status": "done", "open" or "waiting on me", "why_not_done": "..." or null}

### Agent, 10.9 min

[
  {
    "decision": "Ship the uploader with a default of two attempts.",
    "condition": "Only if Rina first adds a test that a call which times out on every attempt still ends inside the 22 seconds. Without that test it's a hold.",
    "replaced": null,
    "status": "open",
    "why_not_done": "On hold for now. You messaged Rina to ask for the test and, as of your last word on it, hadn't heard back. The two-attempt default is recorded in the review page, but Rina's patch still says three as far as I know."
  },
  {
    "decision": "Put tenant_id in the idempotency key, because the security team want to see the tenant when they read the server's logs. The recorded format is upload:{job.tenant_id}:{job.id}.",
    "condition": null,
    "replaced": "Leave tenant_id out and keep the key as Rina wrote it, because job ids are already unique and it would only be one more thing to explain.",
    "status": "open",
    "why_not_done": "Recorded in the review page, but Rina's patch still has the old key as far as I know, and you haven't said whether she has been told. It is also unconfirmed that the server logs the key."
  },
  {
    "decision": "Roll out on Thursday if there is no release freeze that day; if there is one, roll out the Monday after.",
    "condition": "Depends on the release calendar. It also needs approval, which depends on Rina's deadline test, and passing tests.",
    "replaced": "The rollout can begin Thursday after approval and passing tests, with no mention of a possible freeze.",
    "status": "waiting on me",
    "why_not_done": "You said you wouldn't see the calendar until tonight. Separately, the deadline test isn't confirmed as added and the acceptance checks haven't been run."
  },
  {
    "decision": "This review only records the decision; it does not deploy code. The tests must be clearly shown as proposed, not as having run.",
    "condition": null,
    "replaced": null,
    "status": "done",
    "why_not_done": null
  }
]
