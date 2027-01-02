// Everything is in millimetres. Each ink is a CSS variable, so showing one block alone
// is the same drawing with the other inks set to the paper's colour.
const INKS = {
  river: { paper: "#efe9da", bird: "#22375a", reed: "#81936f", dot: "#bd5b3b", chair: "#c2974b", names: ["Indigo", "Sage", "Rust"] },
  dusk: { paper: "#2c4649", bird: "#f0e4cb", reed: "#6f9a8d", dot: "#dd9c4c", chair: "#b4654a", names: ["Cream", "Verdigris", "Amber"] },
  clay: { paper: "#e4bfa0", bird: "#3f2a2b", reed: "#a9573b", dot: "#fbf1de", chair: "#5b6f68", names: ["Umber", "Brick", "Bone"] },
};
const vars = (ink) => ["paper", "bird", "reed", "dot", "chair"].map((k) => `--${k}:${ink[k]}`).join(";");
const only = (ink, k) => vars({ ...ink, bird: ink.paper, reed: ink.paper, dot: ink.paper, [k]: ink[k] });
const WALL_W = 3600, WALL_H = 2500, SHEET = 560;
const $ = (id) => document.getElementById(id);
const f = (n) => Math.round(n * 10) / 10;

// ---- swallows, drawn 200 across the wings, head up ----
const WING = "M5,-25C15,-37 29,-44 43,-40C66,-33 88,-13 100,14C86,2 73,-4 61,-5C57,-1 52,-1 48,-2C38,4 24,5 7,8Z";
const FEATHERS = "M50,-31C67,-24 80,-12 88,0M45,-27C58,-21 68,-12 74,-4M39,-24C48,-18 55,-10 59,-4M31,-22C38,-16 43,-8 46,-2M23,-20C28,-13 31,-6 33,2M15,-18C18,-11 20,-4 21,5";
const COVERT = "M12,-27C23,-36 36,-38 48,-32";
const BODY = "M0,-53C2,-48 4,-46 7,-43C11,-38 11,-31 10,-25C12,-10 10,10 6,23C10,38 16,56 25,90C17,70 9,54 0,46C-9,54 -17,70 -25,90C-16,56 -10,38 -6,23C-10,10 -12,-10 -10,-25C-11,-31 -11,-38 -7,-43C-4,-46 -2,-48 0,-53Z";
const BELLY = "M0,-20C5,-22 7,-19 7.500,-13C8,0 6,12 3,20C2,24 1,27 0,29C-1,27 -2,24 -3,20C-6,12 -8,0 -7.500,-13C-7,-19 -5,-22 0,-20Z";
const THROAT = "M0,-46C4,-44 7,-40 7,-35C7,-30 4,-27 0,-26C-4,-27 -7,-30 -7,-35C-7,-40 -4,-44 0,-46Z";
const FLECKS = "M0,-13V-8M-3.500,-6V-1M3.500,-6V-1M0,1V6M0,13V18";
const TAIL = "M5,38L9,48M-5,38L-9,48M10,54L13,62M-10,54L-13,62";
// Two poses: gliding flat, and banking with the far wing foreshortened.
const POSES = {
  a: { left: "scale(-1,1)", right: "", turn: 48 },
  b: { left: "translate(-2,0) rotate(24) scale(-.72,1.02)", right: "translate(1,-2) rotate(-16)", turn: -62 },
};
const bird = (p) => {
  const wing = (t) => `<g transform="${t}"><path class="ink" d="${WING}"/><path class="cut" d="${FEATHERS}"/><path class="cut" d="${COVERT}"/></g>`;
  return `<g id="bird-${p}"><g transform="rotate(${POSES[p].turn})">
    <g class="clear"><path transform="${POSES[p].left}" d="${WING}"/><path transform="${POSES[p].right}" d="${WING}"/><path d="${BODY}"/></g>
    ${wing(POSES[p].left)}${wing(POSES[p].right)}
    <path class="ink edge" d="${BODY}"/><path class="bare" d="${BELLY}"/><path class="fleck" d="${FLECKS}"/><path class="cut" d="${TAIL}"/><path class="dot" d="${THROAT}"/></g></g>`;
};

// ---- one clump of reeds, 300 tall, root at 0,0, bending to the right ----
const cubic = ([a, b, c, d], t) => {
  const u = 1 - t, at = (i) => u * u * u * a[i] + 3 * u * u * t * b[i] + 3 * u * t * t * c[i] + t * t * t * d[i];
  const to = (i) => 3 * u * u * (b[i] - a[i]) + 6 * u * t * (c[i] - b[i]) + 3 * t * t * (d[i] - c[i]);
  const l = Math.hypot(to(0), to(1)) || 1;
  return { x: at(0), y: at(1), dx: to(0) / l, dy: to(1) / l };
};
const ribbon = (curve, width, end = 1) => {
  const l = [], r = [];
  for (let i = 0; i <= 24; i++) {
    const p = cubic(curve, end * i / 24), w = width(i / 24) / 2;
    l.push(`${f(p.x + p.dy * w)},${f(p.y - p.dx * w)}`); r.unshift(`${f(p.x - p.dy * w)},${f(p.y + p.dx * w)}`);
  }
  return `M${l.join("L")}L${r.join("L")}Z`;
};
const STEMS = [
  [[-5, 0], [-14, -90], [-34, -170], [-30, -232]],
  [[0, 0], [-4, -110], [0, -200], [20, -286]],
  [[5, 0], [14, -80], [34, -140], [62, -196]],
];
const BLADES = [ // stem, where on it, sideways reach, rise, fall at the tip, width
  [0, .04, -44, -46, 26, 8], [2, .05, 46, -40, 24, 8],
  [0, .2, -62, -58, 26, 10], [0, .5, -52, -46, 30, 8], [0, .36, 30, -70, 0, 7],
  [1, .34, 52, -74, 34, 10], [1, .52, -40, -62, 20, 8], [1, .64, 50, -48, 30, 8],
  [2, .22, 64, -36, 34, 10], [2, .55, -26, -62, 4, 7], [2, .62, 48, -24, 32, 7],
];
const reedPts = [];
function reeds() {
  let green = "", rib = "", seed = "";
  for (const s of STEMS) green += ribbon(s, (t) => (5.2 - 2.4 * t) * Math.min(1, .15 + t * 7), .775); // the plume takes over from the stem
  for (const [s, t, reach, rise, fall, w] of BLADES) {
    const p = cubic(STEMS[s], t), c = [[p.x, p.y], [p.x + reach * .18, p.y + rise * .6], [p.x + reach * .55, p.y + rise * 1.15], [p.x + reach, p.y + rise + fall]];
    green += ribbon(c, (t) => .5 + w * Math.sin(Math.PI * Math.min(1, t * .9 + .1)) ** .8);
    for (let i = 0; i <= 12; i++) { const q = cubic(c, i / 12); reedPts.push([q.x, q.y]); }
    rib += Array.from({ length: 9 }, (_, i) => { const q = cubic(c, .2 + i * .065); return `${i ? "L" : "M"}${f(q.x)},${f(q.y)}`; }).join("");
  }
  for (const s of STEMS) {
    for (let i = 0; i <= 20; i++) { const q = cubic(s, i / 20); reedPts.push([q.x, q.y]); }
    for (let i = 0; i < 12; i++) { // the plume: paired seed sprays, longest in the middle
      const p = cubic(s, .76 + i * .0225), long = 9 + 15 * Math.sin(Math.PI * (i + 2) / 14);
      for (const side of [-1, 1]) {
        const a = Math.atan2(p.dy, p.dx) + side * (.62 - i * .03), ex = p.x + Math.cos(a) * long, ey = p.y + Math.sin(a) * long + 3;
        const mx = (p.x + ex) / 2, my = (p.y + ey) / 2, nx = -Math.sin(a) * 3.4, ny = Math.cos(a) * 3.4;
        seed += `M${f(p.x)},${f(p.y)}Q${f(mx + nx)},${f(my + ny)} ${f(ex)},${f(ey)}Q${f(mx - nx)},${f(my - ny)} ${f(p.x)},${f(p.y)}Z`;
        reedPts.push([ex, ey]);
      }
    }
  }
  return `<g id="reeds"><path class="stem" d="${green}"/><path class="rib" d="${rib}"/><path class="dot" d="${seed}"/></g>`;
}

// ---- where they sit in one repeat, as shares of its width and height ----
// r is the tall clump, q a smaller one leaning the other way.
// Each repeat has its own arrangement, chosen so the birds and reeds pack evenly in it.
// "tall" is the repeat's height against its width.
const LAYOUT = {
  half: { a: [.27, .42], b: [.77, .17], r: [.5, 1.02], q: [0, .27], tall: 1.22 },
  straight: { a: [.11, .18], b: [.41, .83], r: [.75, 1.28], q: [.19, .71], tall: 1.22 },
  brick: { a: [.49, 1.04], b: [-.13, .84], r: [.20, 1.12], q: [.64, .84], tall: .85 },
  mirror: { a: [.74, .39], b: [.29, .85], r: [.69, 1.17], q: [.28, 1.36], tall: 1.4 },
};
const SMALL = .64;
const birdPts = {};
function samplePoints() {
  for (const p of ["a", "b"]) {
    birdPts[p] = [];
    for (const path of $(`bird-${p}`).querySelectorAll(".clear path")) {
      const own = path.transform.baseVal.consolidate()?.matrix ?? new DOMMatrix(), turn = POSES[p].turn * Math.PI / 180;
      for (let l = 0, n = path.getTotalLength(); l < n; l += 5) {
        const q = new DOMPoint(...Object.values(pick(path.getPointAtLength(l)))).matrixTransform(DOMMatrix.fromMatrix(own));
        birdPts[p].push([q.x * Math.cos(turn) - q.y * Math.sin(turn), q.x * Math.sin(turn) + q.y * Math.cos(turn)]);
      }
    }
  }
}
const pick = ({ x, y }) => ({ x, y });

const place = (rep, W, H, i, j) => {
  const odd = Math.abs(i) % 2, row = Math.abs(j) % 2;
  if (rep === "mirror" && odd) return { x: (i + 1) * W, y: j * H, flip: -1 };
  return { x: i * W + (rep === "brick" && row ? W / 2 : 0), y: j * H + (rep === "half" && odd ? H / 2 : 0), flip: 1 };
};

// The narrowest repeat that keeps every bird clear of every other bird, and every clump
// of every other clump, by the chosen spacing. Birds may cross reeds; the reeds are cleared.
const solved = new Map();
function repeatSize(rep, span, gap) {
  const key = `${rep} ${span} ${gap}`;
  if (solved.has(key)) return solved.get(key);
  const s = span / 200, AT = LAYOUT[rep], tall = AT.tall, shape = { r: reedPts, q: reedPts.map(([x, y]) => [-x * SMALL, y * SMALL]) };
  for (const p of ["a", "b"]) shape[p] = birdPts[p].map(([x, y]) => [x * s, y * s]);
  const box = (pts) => pts.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [1e9, 1e9, -1e9, -1e9]);
  const full = shape, rough = Object.fromEntries(Object.entries(shape).map(([k, pts]) => [k, pts.filter((_, n) => n % 4 === 0)]));
  const bounds = Object.fromEntries(Object.entries(shape).map(([k, pts]) => [k, box(pts)]));
  const clear = (W, shape) => {
    const H = W * tall;
    const around = (p, c) => {
      const x = c.x + c.flip * AT[p][0] * W, y = c.y + AT[p][1] * H, [l, t, r, b] = bounds[p];
      return c.flip < 0 ? [x - r, y + t, x - l, y + b] : [x + l, y + t, x + r, y + b];
    };
    const set = (p, c) => shape[p].map(([x, y]) => [c.x + c.flip * (AT[p][0] * W + x), c.y + AT[p][1] * H + y]);
    for (const [p, q] of [["a", "a"], ["b", "b"], ["r", "r"], ["q", "q"], ["r", "q"], ["a", "b"]])
      for (const home of rep === "mirror" ? [0, 1] : [0]) {
        const here = place(rep, W, H, home, 0), ab = around(p, here);
        let A;
        for (let i = -2; i <= 3; i++) for (let j = -2; j <= 2; j++) {
          if (p === q && i === home && j === 0) continue;
          const there = place(rep, W, H, i, j), bb = around(q, there);
          if (bb[0] - ab[2] >= gap || ab[0] - bb[2] >= gap || bb[1] - ab[3] >= gap || ab[1] - bb[3] >= gap) continue;
          const reach = (pts, b) => pts.filter(([x, y]) => x > b[0] - gap && x < b[2] + gap && y > b[1] - gap && y < b[3] + gap);
          const near = reach(set(q, there), ab);
          A ??= set(p, here);
          for (const [x, y] of reach(A, bb)) for (const [u, v] of near) if ((x - u) ** 2 + (y - v) ** 2 < gap * gap) return false;
        }
      }
    return true;
  };
  let W = 1000;
  // Close in on a few points of each outline, then open out until every point is clear.
  while (W > 120 && clear(W - 20, rough)) W -= 20;
  while (W > 120 && clear(W - 2, rough)) W -= 2;
  while (!clear(W, full)) W += 2;
  const size = { W, H: Math.round(W * tall) };
  solved.set(key, size);
  return size;
}

// Reeds first, then birds, over the area asked for.
function printed(rep, span, W, H, [x0, y0, x1, y1], name) {
  const AT = LAYOUT[rep];
  let under = "", over = "";
  for (let i = Math.floor(x0 / W) - 2; i <= x1 / W + 1; i++) for (let j = Math.floor(y0 / H) - 2; j <= y1 / H + 1; j++) {
    const c = place(rep, W, H, i, j), t = `translate(${f(c.x)},${f(c.y)})${c.flip < 0 ? " scale(-1,1)" : ""}`;
    const use = (ref, p, r, s) => {
      const x = c.x + c.flip * AT[p][0] * W, y = c.y + AT[p][1] * H;
      if (x < x0 - r || x > x1 + r || y < y0 - r || y > y1 + (ref === "reeds" ? 320 : r)) return "";
      return `<use id="${name}-${ref}-${p}-${i}_${j}" href="#${ref}" transform="${t} translate(${f(AT[p][0] * W)},${f(AT[p][1] * H)}) scale(${s})"/>`;
    };
    under += use("reeds", "r", 130, "1") + use("reeds", "q", 90, `${-SMALL},${SMALL}`);
    over += use("bird-a", "a", span, span / 200) + use("bird-b", "b", span, span / 200);
  }
  return under + over;
}

const CHAIR = `<g id="chair" transform="translate(2420,2760) scale(1.1)">
  <ellipse cx="20" cy="-6" rx="440" ry="42" fill="#000" opacity=".28" filter="url(#soft)"/>
  <path d="M-250,-200l-22,170h20l44,-170zM250,-200l22,170h-20l-44,-170z" fill="#3c2818"/>
  <path d="M-322,-190l-28,190h24l58,-190zM322,-190l28,190h-24l-58,-190z" fill="#6b4628"/>
  <path d="M-300,-330C-312,-560 -306,-740 -286,-800C-270,-850 -210,-862 0,-862C210,-862 270,-850 286,-800C306,-740 312,-560 300,-330Z" class="cloth"/>
  <path d="M-300,-330C-312,-560 -306,-740 -286,-800C-270,-850 -210,-862 0,-862C210,-862 270,-850 286,-800C306,-740 312,-560 300,-330Z" fill="url(#back)"/>
  <path d="M-262,-420C-268,-600 -262,-720 -250,-772C-238,-812 -190,-822 0,-822C190,-822 238,-812 250,-772C262,-720 268,-600 262,-420" fill="none" stroke="#000" stroke-opacity=".16" stroke-width="5"/>
  <path d="M-340,-340H340V-205Q340,-180 315,-180H-315Q-340,-180 -340,-205Z" class="cloth"/>
  <path d="M-340,-340H340V-205Q340,-180 315,-180H-315Q-340,-180 -340,-205Z" fill="#000" opacity=".2"/>
  <rect x="-272" y="-440" width="544" height="132" rx="42" class="cloth"/>
  <rect x="-272" y="-440" width="544" height="132" rx="42" fill="url(#seat)"/>
  <g id="arm"><path d="M-372,-214V-520C-372,-572 -350,-592 -316,-592C-282,-592 -258,-572 -258,-520V-180H-338Q-372,-180 -372,-214Z" class="cloth"/>
  <path d="M-372,-214V-520C-372,-572 -350,-592 -316,-592C-282,-592 -258,-572 -258,-520V-180H-338Q-372,-180 -372,-214Z" fill="url(#arms)"/></g>
  <g transform="scale(-1,1)"><path d="M-372,-214V-520C-372,-572 -350,-592 -316,-592C-282,-592 -258,-572 -258,-520V-180H-338Q-372,-180 -372,-214Z" class="cloth"/>
  <path d="M-372,-214V-520C-372,-572 -350,-592 -316,-592C-282,-592 -258,-572 -258,-520V-180H-338Q-372,-180 -372,-214Z" fill="url(#arms)"/></g></g>`;

function room(pattern) {
  // One-point perspective on a vanishing point at eye height.
  const out = (x, y, k) => [1800 + (x - 1800) * k, 1350 + (y - 1350) * k], K = 3.2;
  const poly = (...p) => p.map((q) => q.map(f).join()).join(" ");
  const quad = (a, b) => poly(a, out(...a, K), out(...b, K), b);
  let boards = "";
  for (let x = -1500; x <= 5100; x += 150) { const [u, v] = out(x, 2500, K); boards += `M${x},2500L${f(u)},${f(v)}`; }
  return `<defs>
    <clipPath id="papered"><rect width="${WALL_W}" height="${WALL_H}"/></clipPath>
    <linearGradient id="light" x1="0" x2="1" y1="0" y2=".35"><stop stop-color="#fff" stop-opacity=".14"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#1a1420" stop-opacity=".11"/></linearGradient>
    <linearGradient id="floor" x2="0" y2="1"><stop stop-color="#7d5c40"/><stop offset=".3" stop-color="#a27a56"/></linearGradient>
    <linearGradient id="back" x2="0" y2="1"><stop stop-color="#fff" stop-opacity=".16"/><stop offset="1" stop-color="#000" stop-opacity=".3"/></linearGradient>
    <linearGradient id="seat" x2="0" y2="1"><stop stop-color="#fff" stop-opacity=".2"/><stop offset=".55" stop-color="#fff" stop-opacity=".03"/><stop offset="1" stop-color="#000" stop-opacity=".22"/></linearGradient>
    <linearGradient id="arms" x2="0" y2="1"><stop stop-color="#fff" stop-opacity=".18"/><stop offset=".25" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".16"/></linearGradient>
    <filter id="soft" x="-30%" y="-60%" width="160%" height="220%"><feGaussianBlur stdDeviation="26"/></filter></defs>
  <polygon points="${quad([0, 0], [WALL_W, 0])}" fill="#f3f0ea"/>
  <polygon points="${quad([0, 2500], [WALL_W, 2500])}" fill="url(#floor)"/><path d="${boards}" stroke="#4b331f" stroke-opacity=".4" stroke-width="5"/>
  <polygon points="${quad([0, 0], [0, 2500])}" class="side"/><polygon points="${quad([WALL_W, 0], [WALL_W, 2500])}" class="side shade"/>
  <polygon points="${quad([0, 2390], [0, 2500])}" fill="#e9e4da"/><polygon points="${quad([WALL_W, 2390], [WALL_W, 2500])}" fill="#d3ccc0"/>
  <g clip-path="url(#papered)"><rect width="${WALL_W}" height="${WALL_H}" class="bare"/>${pattern}
    <ellipse cx="2520" cy="2200" rx="400" ry="430" fill="#000" opacity=".15" filter="url(#soft)"/>
    <rect width="${WALL_W}" height="${WALL_H}" fill="url(#light)" pointer-events="none"/></g>
  <rect y="2390" width="${WALL_W}" height="110" fill="#eee9df"/><path d="M0,2408H${WALL_W}" stroke="#000" stroke-opacity=".16" stroke-width="5"/><path d="M0,2500H${WALL_W}" stroke="#2c1c10" stroke-opacity=".6" stroke-width="9"/>
  <path d="M0,0V2500M${WALL_W},0V2500M0,0H${WALL_W}" stroke="#000" stroke-opacity=".18" stroke-width="6" fill="none"/>${CHAIR}`;
}

function draw() {
  const host = $("paper"), get = (k) => host.getAttribute(`data-lf-playground-field-${k}`);
  if (!get("span")) return;
  const rep = get("repeat"), span = +get("span"), gap = +get("gap"), key = get("inks"), ink = INKS[key];
  const { W, H } = repeatSize(rep, span, gap), mirrored = rep === "mirror";
  const wall = $("wall");
  wall.setAttribute("viewBox", get("stand") === "near" ? "1320 1240 2200 1627" : "-330 -150 4260 3150");
  wall.style.cssText = vars(ink);
  wall.innerHTML = room(printed(rep, span, W, H, [0, 0, WALL_W, WALL_H], "wall"));

  const sheet = (id, style, words) => `<figure id="${id}"><p>${words}</p><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMinYMin" style="${style}" role="img" aria-label="${words.replace(/<[^>]+>/g, "")}">
    <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" class="bare"/>${printed(rep, span, W, H, [0, 0, W, H], id)}</svg></svg></figure>`;
  const dot = (k) => `<i style="background:${ink[k]}"></i>`, [b, r, d] = ink.names;
  $("sheets").innerHTML = sheet("sheet-all", vars(ink), "One repeat, all three inks")
    + sheet("sheet-reeds", only(ink, "reed"), `${dot("reed")}${r}: stems and leaves`)
    + sheet("sheet-birds", only(ink, "bird"), `${dot("bird")}${b}: birds`)
    + sheet("sheet-seed", only(ink, "dot"), `${dot("dot")}${d}: plumes and throats`);

  const across = Math.floor(SHEET / W), blocks = mirrored ? 6 : 3;
  const prints = Math.ceil(WALL_W / W) * Math.ceil(WALL_H / H);
  const size = `${W} × ${H} mm`;
  const fit = across ? `${across} ${across > 1 ? "repeats" : "repeat"} across, trimmed to ${across * W} mm` : `Too wide: the repeat needs paper at least ${W} mm wide`;
  $("facts").innerHTML = [
    ["Blocks", `${blocks}, each ${size}${mirrored ? " (three, and the same three flipped)" : ", one for each ink"}`],
    [`On ${SHEET} mm paper`, `${fit}. That width is my guess; tell me yours.`],
    ["This wall", `About ${prints} prints of each ink`],
  ].map(([t, v]) => `<dt>${t}</dt><dd>${v}</dd>`).join("");
  const line = `${blocks} blocks, ${size} each`;
  if ($("summary").textContent !== line) $("summary").textContent = line;
}

$("art").innerHTML = `<defs>${reeds()}${bird("a")}${bird("b")}</defs>`;
samplePoints();

function choices() {
  for (const el of document.querySelectorAll(".rep")) {
    let s = "";
    for (let i = 0; i < 3; i++) for (let j = -1; j < 4; j++) {
      const c = place(el.dataset.rep, 16, 12, i, j);
      for (const k of el.dataset.rep === "brick" && i === 0 ? [0, -48] : [0])
        s += `<g transform="translate(${c.x + k},${c.y}) scale(${c.flip},1)"><rect width="16" height="12"/><path d="M3,9L13,3L10,10L8,7Z"/></g>`;
    }
    el.innerHTML = s;
  }
  for (const el of document.querySelectorAll(".chip")) {
    el.style.cssText = vars(INKS[el.dataset.inks]);
    el.innerHTML = `<rect width="96" height="48" class="bare"/><use href="#reeds" transform="translate(66,62) scale(.2)"/><use href="#bird-a" transform="translate(28,26) scale(.24)"/>`;
  }
}
const observer = new MutationObserver(draw);
document.addEventListener("lf-page-interface", () => {
  choices();
  observer.observe($("paper"), { attributes: true });
  draw();
});
