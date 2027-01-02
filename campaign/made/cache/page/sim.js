// An invented day of product-page views, and a replay of it through a cache.
// Every view is simulated one at a time; nothing here is a formula for a hit rate.

export const DAY = 86400;
export const NOON = 43200;
export const SALE_END = 50400;
export const PRODUCTS = 20000;
export const SALE_ITEMS = 40;
export const READ_SECONDS = 0.25; // one product read when the database is free
export const CONNECTIONS = 30; // reads it can run at the same time
export const LIMIT = CONNECTIONS / READ_SECONDS; // 120 reads a second
export const HEADLINE = 0; // product 0 is the offer everyone came for

// mulberry32: the same day on every load.
function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Alias table: draws from a weighted list in constant time.
function picker(weights, rnd) {
  const n = weights.length;
  const total = weights.reduce((a, b) => a + b, 0);
  const keep = new Float64Array(n);
  const other = new Uint16Array(n);
  const small = [];
  const large = [];
  weights.forEach((w, i) => {
    keep[i] = (w * n) / total;
    (keep[i] < 1 ? small : large).push(i);
  });
  while (small.length && large.length) {
    const s = small.pop();
    const l = large[large.length - 1];
    other[s] = l;
    keep[l] -= 1 - keep[s];
    if (keep[l] < 1) small.push(large.pop());
  }
  for (const i of [...small, ...large]) keep[i] = 1;
  return () => {
    const i = (rnd() * n) | 0;
    return rnd() < keep[i] ? i : other[i];
  };
}

const bump = (t, at, width) => Math.exp(-(((t - at) / width) ** 2));

// Ordinary browsing, in views a second: quiet at night, busiest in the evening.
const ordinary = (t) =>
  3 + 15 * bump(t, 13 * 3600, 4.5 * 3600) + 24 * bump(t, 20.5 * 3600, 2.3 * 3600);

// The crowd the sale brings: some arrive early, most at noon.
function crowd(t) {
  if (t < NOON - 900) return 0;
  if (t < NOON) return (40 * (t - NOON + 900)) / 900;
  const since = t - NOON;
  return since < 300
    ? 40 + 360 * Math.min(1, since / 60)
    : 400 * Math.exp(-(since - 300) / 1500);
}

export function makeDay() {
  const rnd = random(20270102);
  const time = new Float64Array(2_400_000);
  const product = new Uint16Array(2_400_000);
  const views = new Uint16Array(DAY);
  const browse = picker(
    Array.from({ length: PRODUCTS - SALE_ITEMS }, (_, i) => (i + 1) ** -0.9),
    rnd,
  );
  const saleItem = picker(
    Array.from({ length: SALE_ITEMS }, (_, i) => (i ? 0.6 / (i + 1) ** 0.5 : 4.2)),
    rnd,
  );
  let n = 0;
  let t = 0;
  for (;;) {
    const o = ordinary(t);
    const c = crowd(t);
    t += -Math.log(1 - rnd()) / (o + c);
    if (t >= DAY) break;
    time[n] = t;
    // Three in four of the sale crowd look at sale items; the rest browse.
    const sale = rnd() * (o + c) < c && rnd() < 0.75;
    product[n] = sale ? saleItem() : SALE_ITEMS + browse();
    views[t | 0]++;
    n++;
  }

  // When each price changes. Sale prices drop at noon and go back at 14:00;
  // 600 other changes fall at random between 08:00 and 20:00.
  const changes = Array.from({ length: PRODUCTS }, () => []);
  for (let i = 0; i < SALE_ITEMS; i++) changes[i].push(NOON, SALE_END);
  for (let i = 0; i < 600; i++)
    changes[SALE_ITEMS + browse()].push(8 * 3600 + rnd() * 12 * 3600);
  for (const list of changes) list.sort((a, b) => a - b);
  return { n, time, product, views, changes };
}

// What happened to one view.
export const CACHED = 0;
export const OLD = 1;
export const READ = 2;
export const WAITED = 3;

// policy: "everyone" | "one-waits" | "serve-old" | "none" (no cache at all)
export function replay(day, { lifetime, entries, policy, grace = 0 }) {
  const { n, time, product, changes } = day;
  const storedAt = new Float64Array(PRODUCTS).fill(-1); // -1: not in the cache
  const wrongFrom = new Float64Array(PRODUCTS); // when the stored price goes out of date
  const landing = new Float64Array(PRODUCTS).fill(-1); // when a shared read will finish

  // Least recently used order, as a linked list with a sentinel at PRODUCTS.
  const next = new Uint16Array(PRODUCTS + 1);
  const prev = new Uint16Array(PRODUCTS + 1);
  next[PRODUCTS] = prev[PRODUCTS] = PRODUCTS;
  let held = 0;
  const unlink = (p) => {
    next[prev[p]] = next[p];
    prev[next[p]] = prev[p];
  };
  const toFront = (p) => {
    const f = next[PRODUCTS];
    next[PRODUCTS] = p;
    prev[p] = PRODUCTS;
    next[p] = f;
    prev[f] = p;
  };

  // The database: reads finish in the order they were asked for, CONNECTIONS at a time.
  const readProduct = new Uint16Array(n);
  const readEnd = new Float64Array(n);
  let asked = 0;
  let landed = 0;

  const reads = new Uint16Array(DAY);
  const hits = new Uint16Array(DAY);
  const wrong = new Float32Array(DAY); // longest any price shown this second had been out of date
  let old = 0;
  let waits = 0;
  let waitTotal = 0;
  let longestWait = 0;
  let wrongViews = 0;
  let longestWrong = 0;

  const ask = (p, t) => {
    const free = asked >= CONNECTIONS ? readEnd[asked - CONNECTIONS] : 0;
    const end = Math.max(t, free) + READ_SECONDS;
    readProduct[asked] = p;
    readEnd[asked++] = end;
    reads[t | 0]++;
    return end;
  };

  const store = (p, end) => {
    const seen = end - READ_SECONDS; // the price as it was when the read began
    if (storedAt[p] >= 0) unlink(p);
    else if (held === entries) {
      const last = prev[PRODUCTS];
      unlink(last);
      storedAt[last] = -1;
    } else held++;
    toFront(p);
    storedAt[p] = end;
    let from = Infinity;
    for (const c of changes[p])
      if (c > seen) {
        from = c;
        break;
      }
    wrongFrom[p] = from;
    landing[p] = -1;
  };

  // A close-up of the first time the headline offer's entry has expired in the rush.
  let closeUp = null;

  for (let i = 0; i < n; i++) {
    const t = time[i];
    const p = product[i];
    const s = t | 0;
    if (policy !== "none")
      while (landed < asked && readEnd[landed] <= t) {
        store(readProduct[landed], readEnd[landed]);
        landed++;
      }

    const age = storedAt[p] >= 0 ? t - storedAt[p] : Infinity;
    let kind;
    let end = t;
    let refresh = false;
    if (age < lifetime) kind = CACHED;
    else if (policy === "serve-old" && age < lifetime + grace) {
      kind = OLD;
      if (landing[p] < 0) {
        landing[p] = ask(p, t);
        refresh = true;
      }
    } else if (policy === "none" || policy === "everyone") {
      kind = READ;
      end = ask(p, t);
    } else if (landing[p] < 0) {
      kind = READ;
      end = landing[p] = ask(p, t);
    } else {
      kind = WAITED;
      end = landing[p];
    }

    if (kind <= OLD) {
      hits[s]++;
      if (kind === OLD) old++;
      unlink(p);
      toFront(p);
      const late = t - wrongFrom[p];
      if (late > 0) {
        wrongViews++;
        if (late > wrong[s]) wrong[s] = late;
        if (late > longestWrong) longestWrong = late;
      }
    } else {
      waits++;
      waitTotal += end - t;
      if (end - t > longestWait) longestWait = end - t;
    }

    if (p === HEADLINE && t > NOON + 120 && policy !== "none") {
      if (!closeUp && kind !== CACHED) closeUp = { at: t, views: [] };
      if (closeUp && t < closeUp.at + 0.65)
        closeUp.views.push({
          at: t - closeUp.at,
          end: (refresh ? landing[p] : end) - closeUp.at,
          kind,
          refresh,
        });
    }
  }
  if (closeUp) {
    // The views just before it, all answered from the cache.
    for (let i = 0; i < n && time[i] < closeUp.at; i++)
      if (product[i] === HEADLINE && time[i] >= closeUp.at - 0.15)
        closeUp.views.push({ at: time[i] - closeUp.at, end: time[i] - closeUp.at, kind: CACHED });
    closeUp.views.sort((a, b) => a.at - b.at);
  }

  let busiest = 0;
  let busiestAt = 0;
  let overloaded = 0;
  for (let s = 0; s < DAY; s++) {
    if (reads[s] > busiest) {
      busiest = reads[s];
      busiestAt = s;
    }
    if (reads[s] > LIMIT) overloaded++;
  }
  return {
    views: n,
    hitRate: (n - waits) / n,
    old,
    waits,
    meanWait: waitTotal / n,
    longestWait,
    totalReads: asked,
    busiest,
    busiestAt,
    overloaded,
    wrongViews,
    longestWrong,
    // The longest the settings allow: the entry's life, plus the read that filled it.
    canBeWrong:
      policy === "none" ? 0 : lifetime + (policy === "serve-old" ? grace : 0) + READ_SECONDS,
    perSecond: { reads, hits, wrong },
    closeUp,
  };
}
