/* node-diff3 4.0.0, https://github.com/bhousel/node-diff3, MIT licence */
function T(c, r) {
  let h = { buffer1index: -1, buffer2index: -1, chain: null },
    d = Math.min(c.length, r.length);
  for (let t = 0; t < d && c[t] === r[t]; t++)
    h = { buffer1index: t, buffer2index: t, chain: h };
  let x = h.buffer1index + 1,
    i = 16,
    l = new Map(),
    m = [];
  for (let t = x; t < r.length; t++) {
    let f = r[t],
      s = l.get(f);
    s ? (s.push(t), s.length === i + 1 && m.push(s)) : l.set(f, [t]);
  }
  let u = new Uint8Array(r.length),
    e = new Int32Array(r.length).fill(-1),
    b = new Map(),
    n = 0;
  for (let t of m) {
    b.set(t, n);
    for (let f = 0; f < t.length; f++) e[t[f]] = n + f;
    n += t.length;
  }
  let a = 1;
  for (; a < n;) a <<= 1;
  let o = new Int32Array(2 * a);
  o.fill(1, a, a + n);
  for (let t = a - 1; t > 0; t--) o[t] = o[2 * t] + o[2 * t + 1];
  function w(t) {
    if (t >= n) return -1;
    let f = t + a;
    for (; o[f] === 0;) {
      for (; f & 1;) f >>= 1;
      if (f === 0) return -1;
      f++;
    }
    for (; f < a;) f = o[2 * f] ? 2 * f : 2 * f + 1;
    return f - a;
  }
  function v(t, f) {
    u[t] = f ? 1 : 0;
    let s = e[t];
    if (s < 0) return;
    let L = f ? -1 : 1;
    for (let k = s + a; k > 0; k >>= 1) o[k] += L;
  }
  function E(t, f) {
    let s = p[t];
    s !== f && (s && v(s.buffer2index, !1), v(f.buffer2index, !0), (p[t] = f));
  }
  let p = [h];
  for (let t = x; t < c.length; t++) {
    let f = c[t],
      s = l.get(f);
    if (!s) continue;
    let L = s.length > i ? b.get(s) : -1,
      k = 0,
      S = p[0],
      I = 0;
    for (;;) {
      let D = p[k].buffer2index,
        g = I,
        M = s.length;
      for (; g < M;) {
        let C = (g + M) >>> 1;
        s[C] <= D ? (g = C + 1) : (M = C);
      }
      if (L < 0) {
        for (; g < s.length && u[s[g]];) g++;
        if (g === s.length) break;
        I = g;
      } else {
        let C = w(L + g);
        if (C === -1 || C >= L + s.length) break;
        I = C - L;
      }
      let y = s[I];
      for (g = k + 1, M = p.length; g < M;) {
        let C = (g + M) >>> 1;
        p[C].buffer2index < y ? (g = C + 1) : (M = C);
      }
      let H = g - 1,
        $ = { buffer1index: t, buffer2index: y, chain: p[H] };
      if ((E(k, S), (k = H + 1), (S = $), k === p.length)) break;
      I++;
    }
    E(k, S);
  }
  return p[p.length - 1];
}
function F(c, r) {
  let h = T(c, r),
    d = [],
    x = c.length,
    i = r.length;
  for (let l = h; l !== null; l = l.chain) {
    let m = x - l.buffer1index - 1,
      u = i - l.buffer2index - 1;
    ((x = l.buffer1index),
      (i = l.buffer2index),
      (m || u) &&
        d.push({
          buffer1: [x + 1, m],
          buffer1Content: c.slice(x + 1, x + 1 + m),
          buffer2: [i + 1, u],
          buffer2Content: r.slice(i + 1, i + 1 + u),
        }));
  }
  return (d.reverse(), d);
}
function j(c, r, h) {
  let d = [];
  function x(e, b) {
    d.push({
      ab: b,
      oStart: e.buffer1[0],
      oLength: e.buffer1[1],
      abStart: e.buffer2[0],
      abLength: e.buffer2[1],
    });
  }
  (F(r, c).forEach((e) => x(e, "a")),
    F(r, h).forEach((e) => x(e, "b")),
    d.sort((e, b) => e.oStart - b.oStart));
  let i = [],
    l = 0;
  function m(e) {
    e > l &&
      (i.push({
        stable: !0,
        buffer: "o",
        bufferStart: l,
        bufferLength: e - l,
        bufferContent: r.slice(l, e),
      }),
      (l = e));
  }
  let u = 0;
  for (; u < d.length;) {
    let e = d[u++],
      b = e.oStart,
      n = e.oStart + e.oLength,
      a = [e];
    for (m(b); u < d.length;) {
      let o = d[u],
        w = o.oStart;
      if (w > n) break;
      ((n = Math.max(n, w + o.oLength)), a.push(o), u++);
    }
    if (a.length === 1) {
      if (e.abLength > 0) {
        let o = e.ab === "a" ? c : h;
        i.push({
          stable: !0,
          buffer: e.ab,
          bufferStart: e.abStart,
          bufferLength: e.abLength,
          bufferContent: o.slice(e.abStart, e.abStart + e.abLength),
        });
      }
    } else {
      let o = { a: [c.length, -1, r.length, -1], b: [h.length, -1, r.length, -1] };
      for (let t of a) {
        let f = t.oStart,
          s = f + t.oLength,
          L = t.abStart,
          k = L + t.abLength,
          S = o[t.ab];
        ((S[0] = Math.min(L, S[0])),
          (S[1] = Math.max(k, S[1])),
          (S[2] = Math.min(f, S[2])),
          (S[3] = Math.max(s, S[3])));
      }
      let w = o.a[0] + (b - o.a[2]),
        v = o.a[1] + (n - o.a[3]),
        E = o.b[0] + (b - o.b[2]),
        p = o.b[1] + (n - o.b[3]);
      i.push({
        stable: !1,
        aStart: w,
        aLength: v - w,
        aContent: c.slice(w, v),
        oStart: b,
        oLength: n - b,
        oContent: r.slice(b, n),
        bStart: E,
        bLength: p - E,
        bContent: h.slice(E, p),
      });
    }
    l = n;
  }
  return (m(r.length), i);
}
function P(c, r) {
  for (let h of r) c.push(h);
}
function A(c, r) {
  return typeof c == "string" ? c.split(r) : c;
}
function q(c, r, h, d) {
  let i = { ...{ excludeFalseConflicts: !0, stringSeparator: /\s+/ }, ...d },
    l = j(A(c, i.stringSeparator), A(r, i.stringSeparator), A(h, i.stringSeparator)),
    m = [],
    u = [];
  function e() {
    (u.length && m.push({ ok: u }), (u = []));
  }
  function b(n, a) {
    if (n.length !== a.length) return !1;
    for (let o = 0; o < n.length; o++) if (n[o] !== a[o]) return !1;
    return !0;
  }
  return (
    l.forEach((n) => {
      n.stable
        ? P(u, n.bufferContent)
        : i.excludeFalseConflicts && b(n.aContent, n.bContent)
          ? P(u, n.aContent)
          : (e(),
            m.push({
              conflict: {
                a: n.aContent,
                aIndex: n.aStart,
                o: n.oContent,
                oIndex: n.oStart,
                b: n.bContent,
                bIndex: n.bStart,
              },
            }));
    }),
    e(),
    m
  );
}
export { q as diff3Merge };
