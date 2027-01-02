// A made-up outage, replayed tick by tick. Same settings, same result every time.
export const MODEL = {
  tick: 0.1, // s
  demand: 100, // customers pressing Pay, per second
  capacity: 150, // payments the provider can take, per second
  refusalCost: 0.3, // work to refuse a call, as a share of the work to take a payment
  hangs: 20, // s: calls go in, nothing comes back
  crashes: 30, // s: every call still held fails at once; calls are refused
  repaired: 60, // s: back at full capacity
  shown: 180, // s drawn and counted
  refusedIn: 0.1, // s for a refusal to reach us
  paidIn: 0.4, // s for a payment to go through
  prompt: 3, // s a customer may wait and still count as paid promptly
};

/** Repeatable random number in [0, 1) for a customer's nth try. */
function dice(a, b) {
  let h = Math.imul(a + 1, 0x9e3779b1) ^ Math.imul(b + 1, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** Wait before retry n (1-based), before it is varied. */
export const plainWait = (s, n) => s.wait * (s.growth === "double" ? 2 ** (n - 1) : 1);

export function simulate(s) {
  const M = MODEL;
  const ticks = Math.round(1 / M.tick);
  const perTick = M.demand / ticks;
  const end = (M.shown + 65) * ticks; // later customers keep arriving while counted ones finish
  const counted = M.demand * M.shown;
  const total = perTick * end;
  const due = Array.from({ length: end + 1 }, () => []);
  const tries = new Uint8Array(total);
  const paid = new Uint8Array(total);
  const wait = new Float32Array(total).fill(-1); // from pressing Pay to the answer
  const log = new Map(); // tries of the first customer in each second
  const secs = Array.from({ length: M.shown }, () => ({
    first: 0, retry: 0, refused: 0, prompt: 0, late: 0, failed: 0,
  }));
  const pressed = (c) => Math.floor(c / perTick) / ticks;
  const note = (c, at, got) => {
    if (c < counted && c % M.demand === 0) {
      if (!log.has(c)) log.set(c, []);
      log.get(c).push({ at: at - pressed(c), got });
    }
  };
  const finish = (c, ok, at) => {
    paid[c] = ok ? 1 : 0;
    wait[c] = at - pressed(c);
  };
  // A try failed at `at`: book the next one, or give up.
  const again = (c, at) => {
    const n = tries[c];
    if (n > s.retries) return finish(c, false, at);
    const spread = (s.vary / 100) * (2 * dice(c, n) - 1);
    const next = at + plainWait(s, n) * (1 + spread);
    if (next - pressed(c) > s.giveUp) return finish(c, false, at);
    const slot = Math.max(Math.round(next * ticks), Math.round(at * ticks));
    if (slot < end) due[slot].push(c);
  };

  let debt = 0; // refusing work the provider has not got through yet
  let carry = 0;
  for (let k = 0; k < end; k++) {
    const t = k / ticks;
    const calls = due[k];
    for (let i = 0; i < perTick; i++) calls.push(k * perTick + i);
    const sec = secs[Math.floor(t)];
    for (const c of calls) {
      if (sec) sec[tries[c] ? "retry" : "first"]++;
      tries[c]++;
    }
    if (t >= M.hangs && t < M.crashes) {
      for (const c of calls) {
        const limit = pressed(c) + s.giveUp;
        note(c, t, "held");
        if (limit < M.crashes) finish(c, false, limit);
        else again(c, M.crashes);
      }
      continue;
    }
    let take = 0;
    if (t < M.hangs || t >= M.repaired) {
      const room = M.capacity / ticks - debt;
      if (calls.length <= room) {
        take = calls.length;
        debt = 0;
      } else {
        const exact = Math.max(0, (room - M.refusalCost * calls.length) / (1 - M.refusalCost));
        take = Math.floor(exact + carry);
        carry = exact + carry - take;
        debt += take + M.refusalCost * (calls.length - take) - M.capacity / ticks;
        debt = Math.max(0, debt);
        // Who gets in is chance, not who came first.
        for (let i = calls.length - 1; i > 0; i--) {
          const j = Math.floor(dice(calls[i], k) * (i + 1));
          [calls[i], calls[j]] = [calls[j], calls[i]];
        }
      }
    }
    calls.forEach((c, i) => {
      note(c, t, i < take ? "paid" : "refused");
      if (i < take) finish(c, true, t + M.paidIn);
      else {
        if (sec) sec.refused++;
        again(c, t + M.refusedIn);
      }
    });
    due[k] = null;
  }

  const waits = [];
  const sum = { failed: 0, late: 0, prompt: 0, failedAfter: 0 };
  for (let c = 0; c < counted; c++) {
    const kind = !paid[c] ? "failed" : wait[c] > M.prompt ? "late" : "prompt";
    sum[kind]++;
    secs[Math.floor(c / M.demand)][kind]++;
    waits.push(wait[c]);
  }
  let clear = M.repaired;
  secs.forEach((x, i) => { if (i >= M.repaired && x.refused) clear = i + 1; });
  const loads = secs.map((x) => x.first + x.retry);
  const peak = Math.max(...loads);
  return {
    secs, ...sum, customers: counted, peak, peakAt: loads.indexOf(peak),
    clear: clear >= M.shown ? null : clear,
    longest: waits.reduce((a, b) => Math.max(a, b), 0),
    sent: loads.reduce((a, b) => a + b, 0),
    customer: (sec) => {
      const c = sec * M.demand;
      return { tries: log.get(c), paid: !!paid[c], wait: wait[c] };
    },
  };
}
