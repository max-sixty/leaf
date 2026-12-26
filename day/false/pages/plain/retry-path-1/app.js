(function () {
  var steps = [], tabs = [];
  var st = { attempt: '1', outcome: 'None', wait: '0.0', slept: '0.0', clock: '0 s' };
  var list = [], pass = 0;
  function add(o) {
    for (var k in o.set || {}) st[k] = o.set[k];
    steps.push({ pass: pass, title: o.title, text: o.text, code: o.code, ran: o.ran === undefined ? -1 : o.ran,
      fresh: o.fresh || 0, list: list.slice(), st: Object.assign({}, st) });
  }
  function tab(label, sub) { tabs.push({ at: steps.length, label: label, sub: sub }); }

  function attempt(n, outcome) {
    pass++; tab('Trip ' + pass, 'before attempt ' + n);
    list = ['before_nothing', 'lambda → DoAttempt()'];
    add({ title: 'iter() starts with a new list of two', code: 'begin_new', fresh: 2,
      text: 'There is no outcome yet, so _begin_iter queues the before= hook and a lambda, then returns early. Nothing in this list adds to it.' });
    add({ title: 'Item 1: the before= hook', code: 'before', ran: 0, text: 'You didn’t pass before=, so this is the default, which does nothing.' });
    add({ title: 'Item 2: return DoAttempt', code: 'doattempt', ran: 1, text: 'DoAttempt is an empty marker object meaning “call the function now”. It is the last item, so iter() returns it.' });
    add({ title: 'Back in __call__: your function runs, attempt ' + n, code: 'call', ran: 1, set: { outcome: outcome },
      text: n < 3 ? 'It raises. The exception is caught and stored in retry_state.outcome, and the loop goes back to iter() to ask what to do about it.'
                  : 'It returns "ok". Even that isn’t handed to you yet: it is stored as the outcome, and the loop asks iter() once more.' });
  }
  function failed(n) {
    pass++; tab('Trip ' + pass, 'attempt ' + n + ' failed');
    list = ['_run_retry', '_post_retry_check_actions'];
    add({ title: 'iter() starts with a new list of two', code: 'begin_done', fresh: 2, text: 'There is an outcome now, so _begin_iter queues a different pair: one item to ask whether to retry, one to act on the answer.' });
    add({ title: 'Item 1: should this outcome be retried?', code: 'run_retry', ran: 0, text: 'The default rule retries any Exception. The outcome is a ValueError, so retry_run_result becomes True.' });
    list = list.concat(['after_nothing', '_run_wait', '_run_stop', '_post_stop_check_actions']);
    add({ title: 'Item 2: the list grows from 2 to 6', code: 'post_retry', ran: 1, fresh: 4, text: 'The answer was yes, so this item appends four more. The for loop is still running, and will reach them.' });
    add({ title: 'Item 3: the after= hook', code: 'after', ran: 2, text: 'Also a default that does nothing.' });
    add({ title: 'Item 4: how long to wait?', code: 'run_wait', ran: 3, set: { wait: '2.0' }, text: 'wait_fixed(2) answers 2.0, which is saved in upcoming_sleep. Nothing sleeps yet.' });
    add({ title: 'Item 5: time to give up?', code: 'run_stop', ran: 4, text: 'stop_after_attempt(3) checks attempt_number ≥ 3. That is ' + n + ' ≥ 3, so stop_run_result is False.' });
    list = list.concat(['next_action', 'lambda → DoSleep(2.0)']);
    add({ title: 'Item 6: the list grows from 6 to 8', code: 'post_stop', ran: 5, fresh: 2, text: 'We aren’t stopping, so it appends the last two. before_sleep= would go between them, but its default is None, so it is skipped.' });
    add({ title: 'Item 7: bookkeeping', code: 'next_action', ran: 6, set: { slept: (2 * n) + '.0' }, text: 'Adds the coming sleep to idle_for and bumps the count in statistics. retry_state.attempt_number hasn’t changed yet.' });
    add({ title: 'Item 8: return DoSleep(2.0)', code: 'dosleep', ran: 7, text: 'DoSleep is a float with a different name, so __call__ can tell it apart from a value. It is the last item, so iter() returns it.' });
    add({ title: 'Back in __call__: clear the outcome, then sleep', code: 'sleep', ran: 7, set: { attempt: String(n + 1), outcome: 'None', clock: (2 * n) + ' s' },
      text: 'The attempt number goes up and the outcome is wiped before the 2-second sleep. With no outcome, the next trip knows to start an attempt.' });
  }

  tab('Start', 'the wrapper');
  add({ title: 'You call the function', code: 'wrap', text: 'You are really calling wrapped_f. It copies the Retrying object for this call, and the copy’s __call__ resets its statistics, creates retry_state and enters the loop.' });
  attempt(1, "ValueError('boom 1')"); failed(1);
  attempt(2, "ValueError('boom 2')"); failed(2);
  attempt(3, "'ok'");
  pass++; tab('Trip 6', 'attempt 3 worked');
  list = ['_run_retry', '_post_retry_check_actions'];
  add({ title: 'iter() starts with a new list of two', code: 'begin_done', fresh: 2, text: 'The same pair as after a failure. _begin_iter only checks that there is an outcome, and leaves judging it to the items.' });
  add({ title: 'Item 1: should this outcome be retried?', code: 'run_retry', ran: 0, text: 'There was no exception, so the default rule says no. retry_run_result is False.' });
  list = list.concat(['lambda → outcome.result()']);
  add({ title: 'Item 2: the list grows from 2 to 3', code: 'post_ok', ran: 1, fresh: 1, text: 'The answer was no, so it appends one item and returns. Nothing asks about waiting or stopping, so stop_after_attempt(3) isn’t consulted on attempt 3.' });
  add({ title: 'Item 3: unwrap the value', code: 'result', ran: 2, text: 'outcome.result() gives back the stored "ok". It is the last item, so iter() returns it.' });
  add({ title: 'Back in __call__: you get "ok"', code: 'ret', ran: 2, text: 'It is neither DoAttempt nor DoSleep, so __call__ returns it. About 4 seconds have passed.' });

  var $ = function (id) { return document.getElementById(id); }, cur = 0;
  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; }
  var btns = tabs.map(function (t) {
    var b = el('button', '', t.label); b.appendChild(el('small', '', t.sub));
    b.onclick = function () { show(t.at); }; $('tabs').appendChild(b); return b;
  });
  var names = [['attempt', 'attempt_number'], ['outcome', 'outcome'], ['wait', 'upcoming_sleep'], ['slept', 'idle_for'], ['clock', 'clock']];
  function show(i) {
    cur = i; var s = steps[i], before = i ? steps[i - 1].st : s.st;
    $('title').textContent = s.title; $('text').textContent = s.text;
    $('count').textContent = 'Step ' + (i + 1) + ' of ' + steps.length;
    $('prev').disabled = i === 0; $('next').disabled = i === steps.length - 1;
    btns.forEach(function (b, k) { b.setAttribute('aria-pressed', k === s.pass); });
    $('len').textContent = s.list.length ? '(' + s.list.length + ' items)' : '(not built yet)';
    var ol = $('list'), back = s.title.indexOf('Back') === 0; ol.textContent = '';
    for (var k = 0; k < 8; k++) {
      var has = k < s.list.length, isNew = has && k >= s.list.length - s.fresh;
      var c = !has ? 'empty' : k === s.ran && !back ? 'now' : k <= s.ran ? 'done' : isNew ? 'new' : '';
      var li = el('li', c);
      if (has) { li.appendChild(el('span', 'i', k + 1)); li.appendChild(el('code', '', s.list[k]));
        li.appendChild(el('span', 's', { now: 'running', done: 'done', 'new': s.ran < 0 ? 'queued' : 'just added', '': 'queued' }[c])); }
      else li.setAttribute('aria-hidden', 'true');
      ol.appendChild(li);
    }
    var d = CODE[s.code], pre = $('code'); $('where').textContent = d.where; pre.textContent = ''; pre.scrollLeft = 0;
    d.lines.forEach(function (l) {
      var row = el('span', l[2] ? 'hl' : ''); row.appendChild(el('span', 'n', l[0])); row.appendChild(document.createTextNode(l[1]));
      pre.appendChild(row); pre.appendChild(document.createTextNode('\n'));
    });
    var dl = $('state'); dl.textContent = '';
    names.forEach(function (n) { dl.appendChild(el('dt', '', n[1])); dl.appendChild(el('dd', s.st[n[0]] !== before[n[0]] ? 'ch' : '', s.st[n[0]])); });
  }
  $('prev').onclick = function () { if (cur) show(cur - 1); };
  $('next').onclick = function () { if (cur < steps.length - 1) show(cur + 1); };
  $('stepper').hidden = false;
  $('stepper').addEventListener('keydown', function (e) {
    if (e.target.id === 'code') return;
    if (e.key === 'ArrowRight') { $('next').onclick(); e.preventDefault(); }
    if (e.key === 'ArrowLeft') { $('prev').onclick(); e.preventDefault(); }
  });
  show(0);
})();
