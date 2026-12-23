// Time is counted in "average requests' worth of work", so one service time = 1.

/** Chance an arriving request finds all c workers busy (Erlang C). */
export function chanceOfWaiting(load, c) {
  let term = 1,
    sum = 1;
  for (let k = 1; k < c; k++) {
    term *= (load * c) / k;
    sum += term;
  }
  const last = (term * load) / (1 - load);
  return last / (sum + last);
}

/** Long-run averages. Random = Poisson arrivals, exponential work. Even = fixed gaps, fixed work. */
export function longRun(load, c, even) {
  if (even) return { wait: 0, line: 0, p95: 1 };
  const pw = chanceOfWaiting(load, c);
  const drain = c * (1 - load);
  const wait = pw / drain;
  const tail = (t) => {
    const both =
      Math.abs(drain - 1) < 1e-6
        ? (1 + t) * Math.exp(-t)
        : (drain * Math.exp(-t) - Math.exp(-drain * t)) / (drain - 1);
    return (1 - pw) * Math.exp(-t) + pw * both;
  };
  let lo = 0,
    hi = 4000;
  for (let i = 0; i < 60; i++) {
    const m = (lo + hi) / 2;
    if (tail(m) > 0.05) lo = m;
    else hi = m;
  }
  return { wait, line: wait * load * c, p95: lo };
}

function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Queue {
  constructor({ load, workers, even, seed = 7 }) {
    this.load = load;
    this.even = even;
    this.rand = random(seed);
    this.now = 0;
    this.nextId = 1;
    this.line = []; // [{ id, at }]
    this.free = Array(workers).fill(Infinity); // when each worker finishes; Infinity = idle
    this.served = 0;
    this.waited = 0;
    this.nextArrival = this.gap();
  }
  exp() {
    return -Math.log(1 - this.rand());
  }
  gap() {
    return (this.even ? 1 : this.exp()) / (this.load * this.free.length);
  }
  work() {
    return this.even ? 1 : this.exp();
  }
  setLoad(load) {
    this.load = load;
    this.nextArrival = this.now + this.gap();
  }
  start(w, req) {
    this.free[w] = this.now + this.work();
    this.served++;
    this.waited += this.now - req.at;
  }
  arrive() {
    const req = { id: this.nextId++, at: this.now };
    const w = this.free.indexOf(Infinity);
    if (w >= 0) this.start(w, req);
    else this.line.push(req);
  }
  /** n extra requests in the same instant, on top of the usual traffic. */
  burst(n) {
    for (let i = 0; i < n; i++) this.arrive();
  }
  advance(dt) {
    const end = this.now + dt;
    for (;;) {
      const done = Math.min(...this.free);
      if (Math.min(done, this.nextArrival) > end) break;
      if (done <= this.nextArrival) {
        this.now = done;
        const w = this.free.indexOf(done);
        this.free[w] = Infinity;
        if (this.line.length) this.start(w, this.line.shift());
      } else {
        this.now = this.nextArrival;
        this.arrive();
        this.nextArrival = this.now + this.gap();
      }
    }
    this.now = end;
  }
}
