"""Draw the four "photos" of `requests/trail-signs/`: 1600 by 1200, made up, seeded.

uv run --frozen python dev/trial/phone-round/draw_photos.py
"""

from pathlib import Path

from playwright.sync_api import sync_playwright

OUT = Path(__file__).resolve().parent / "requests/trail-signs"
DRAW = r"""
const W = 1600, H = 1200, TAU = Math.PI * 2;
let seed = 1;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const R = (a, b) => a + (b - a) * rnd();
const hsl = (h, s, l, a = 1) => `hsla(${h},${s}%,${l}%,${a})`;
const cv = document.querySelector("canvas"); cv.width = W; cv.height = H;
let g = cv.getContext("2d", {willReadFrequently: true});
const shape = (pts, fill) => { g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.fillStyle = fill; g.fill(); };
const grad = (x0, y0, x1, y1, ...stops) => { const f = g.createLinearGradient(x0, y0, x1, y1); stops.forEach((c, i) => f.addColorStop(i / (stops.length - 1), c)); return f; };
// Draws on a layer of its own and blurs that once: a filter on `g` would blur each stroke.
const soft = (px, draw) => { const under = g, layer = document.createElement("canvas"); layer.width = W; layer.height = H; g = layer.getContext("2d", {willReadFrequently: true}); g.setTransform(under.getTransform()); draw(); g = under; g.save(); g.resetTransform(); g.filter = `blur(${px}px)`; g.drawImage(layer, 0, 0); g.restore(); };
function sky(top, low, horizon, clouds) {
  g.fillStyle = grad(0, 0, 0, horizon, top, low); g.fillRect(0, 0, W, horizon + 40);
  soft(26, () => { for (let i = 0; i < clouds; i++) { const x = R(-100, W), y = R(0, horizon * .75), n = 14;
    for (let j = 0; j < n; j++) { g.fillStyle = `rgba(250,250,252,${R(.08, .28)})`; g.beginPath(); g.ellipse(x + R(-190, 190), y + R(-28, 28), R(50, 150), R(16, 46), 0, 0, TAU); g.fill(); } } });
}
function hill(base, wobble, colour, px = 3) { soft(px, () => { const a = R(0, 9), b = R(0, 9), pts = [[-20, H]]; for (let x = -20; x <= W + 20; x += 20) pts.push([x, base + Math.sin(x / 330 + a) * wobble + Math.sin(x / 130 + b) * wobble * .3]); pts.push([W + 20, H]); shape(pts, colour); }); }
function tree(x, foot, size, hue, light, bare = false) {
  g.strokeStyle = hsl(28, 22, 20); g.lineCap = "round";
  const limb = (x, y, a, len, w) => { if (len < size * .035) return; const u = x + Math.cos(a) * len, v = y + Math.sin(a) * len; g.lineWidth = w; g.beginPath(); g.moveTo(x, y); g.lineTo(u, v); g.stroke(); const n = rnd() < .3 ? 3 : 2; for (let i = 0; i < n; i++) limb(u, v, a + R(-.62, .62), len * R(.62, .82), w * .66); };
  limb(x, foot, -Math.PI / 2 + R(-.06, .06), size * .26, size * .045);
  if (bare) return;
  for (let i = 0; i < 900; i++) { const a = R(0, TAU), r = Math.sqrt(rnd()) * size * .42, lx = x + Math.cos(a) * r, ly = foot - size * .68 + Math.sin(a) * r * .85, up = (ly - (foot - size * 1.05)) / (size * .75);
    g.fillStyle = hsl(hue + R(-9, 9), R(26, 46), light + 13 - up * 20 + R(-5, 5), .72); g.beginPath(); g.ellipse(lx, ly, R(size * .012, size * .036), R(size * .009, size * .025), R(0, 3), 0, TAU); g.fill(); }
}
function hedge(y0, y1, x0, x1, hue, light, n = 7000) { shape([[x0, y0 + 14], [x1, y0 + 14], [x1, y1], [x0, y1]], hsl(hue, 30, light * .55)); for (let i = 0; i < n; i++) { const x = R(x0, x1), t = rnd(), y = y0 + Math.sin(x / 47) * 7 + Math.sin(x / 19) * 4 + t * (y1 - y0); g.fillStyle = hsl(hue + R(-12, 12), R(22, 42), light + 9 - t * 15 + R(-6, 6), .85); g.beginPath(); g.ellipse(x, y, R(3, 9), R(2, 5), R(0, 3), 0, TAU); g.fill(); } }
function grass(y0, y1, hue, light, n, keep = () => true) { for (let i = 0; i < n; i++) { const t = Math.pow(i / n, 1.15), y = y0 + t * (y1 - y0), x = R(-10, W + 10); if (!keep(x, y)) continue; const len = 4 + t * 38 * R(.5, 1.2); g.strokeStyle = hsl(hue + R(-14, 12), R(24, 46), light + R(-12, 11), .8); g.lineWidth = .7 + t * 2; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + R(-3, 3), y - len * .6, x + R(-.35, .35) * len, y - len); g.stroke(); } }
function dirt(pts, hue, light, n = 9000) { g.save(); soft(7, () => shape(pts, hsl(hue, 24, light))); g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.clip(); const ys = pts.map((p) => p[1]), lo = Math.min(...ys), hi = Math.max(...ys); for (let i = 0; i < n; i++) { const y = R(lo, hi), t = (y - lo) / (hi - lo), x = R(0, W); g.fillStyle = hsl(hue + R(-6, 8), R(8, 26), light + R(-14, 14), .5); g.beginPath(); g.ellipse(x, y, 1 + t * R(1, 9), .6 + t * R(.5, 4), R(-.3, .3), 0, TAU); g.fill(); } g.restore(); }
// A timber drawn along (x0,y0)-(x1,y1), `w` wide, with grain, knots, a lit edge and a dark one.
function timber(x0, y0, x1, y1, w, hue = 34, light = 45, sat = 16) {
  const len = Math.hypot(x1 - x0, y1 - y0); g.save(); g.translate(x0, y0); g.rotate(Math.atan2(y1 - y0, x1 - x0));
  g.shadowColor = "rgba(0,0,0,.4)"; g.shadowBlur = 12; g.shadowOffsetX = 5; g.shadowOffsetY = 6; g.fillStyle = grad(0, -w / 2, 0, w / 2, hsl(hue, sat, light + 13), hsl(hue, sat, light), hsl(hue, sat, light - 17)); g.fillRect(0, -w / 2, len, w); g.shadowColor = "transparent";
  g.beginPath(); g.rect(0, -w / 2, len, w); g.clip();
  for (let i = 0; i < w * 1.5; i++) { const y = R(-w / 2, w / 2), s = R(-20, len), l = R(len * .1, len * .7); g.strokeStyle = hsl(hue + R(-6, 6), sat, light + R(-22, 14), R(.12, .42)); g.lineWidth = R(.5, 1.9); g.beginPath(); g.moveTo(s, y); g.quadraticCurveTo(s + l / 2, y + R(-3, 3), s + l, y + R(-2, 2)); g.stroke(); }
  for (let i = 0; i < len / 170; i++) { const x = R(0, len), y = R(-w * .3, w * .3); g.fillStyle = hsl(hue - 6, sat + 6, light - 22, .7); g.beginPath(); g.ellipse(x, y, w * .1, w * .06, 0, 0, TAU); g.fill(); }
  for (let i = 0; i < len * w / 1500; i++) { g.fillStyle = hsl(R(72, 100), 26, R(36, 54), .3); g.beginPath(); g.ellipse(R(0, len), R(-w / 2, 0), R(2, 9), R(1, 4), 0, 0, TAU); g.fill(); }
  g.restore(); }
function post(x, top, foot, w, hue, light, sat) { g.save(); soft(9, () => { g.fillStyle = "rgba(10,14,6,.38)"; g.beginPath(); g.ellipse(x + w * .9, foot, w * 1.5, w * .22, 0, 0, TAU); g.fill(); }); g.restore(); timber(x, foot, x, top, w, hue, light, sat); shape([[x - w / 2, top], [x - w / 2 + 9, top - 11], [x + w / 2 + 7, top - 11], [x + w / 2, top]], hsl(hue ?? 34, 15, (light ?? 45) + 21)); }
function wall(x0, x1, y0, y1, size, hue = 38) { g.fillStyle = hsl(hue, 8, 23); g.fillRect(x0, y0, x1 - x0, y1 - y0); for (let y = y0; y < y1; y += size * .62) for (let x = x0 - R(0, size); x < x1;) { const w = size * R(.7, 1.7), h = size * .56, l = R(42, 63); g.fillStyle = grad(x, y, x, y + h, hsl(hue + R(-9, 9), R(6, 15), l + 8), hsl(hue, 10, l - 13)); g.beginPath(); g.roundRect(Math.max(x, x0), y + R(-1, 2), Math.min(w - 5, x1 - Math.max(x, x0)), h, size * .14); g.fill(); for (let k = 0; k < 9; k++) { g.fillStyle = hsl(R(50, 95), 16, R(36, 74), .28); g.beginPath(); g.ellipse(x + R(4, w - 8), y + R(3, h - 3), R(1, 7), R(1, 4), 0, 0, TAU); g.fill(); } x += w; } }
function finish(warm) {
  const v = g.createRadialGradient(W / 2, H / 2, H * .45, W / 2, H / 2, H * .98); v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, "rgba(8,10,14,.42)"); g.fillStyle = v; g.fillRect(0, 0, W, H);
  g.fillStyle = warm; g.fillRect(0, 0, W, H);
  const d = g.getImageData(0, 0, W, H), p = d.data; for (let i = 0; i < p.length; i += 4) { const n = (rnd() - .5) * 17; p[i] += n; p[i + 1] += n; p[i + 2] += n; } g.putImageData(d, 0, 0); }
const scenes = {
  stile() { seed = 11; sky("#8fb0cc", "#dfe6e6", 470, 7); hill(430, 26, "#93a7a4"); hill(480, 22, "#7f9670"); soft(1.6, () => { for (const [x, s] of [[120, 210], [300, 170], [1130, 200], [1330, 260], [1510, 210]]) tree(x, 545, s, 92, 34); });
    hill(545, 10, "#7d9455", 2); grass(545, 760, 82, 42, 9000); dirt([[760, 560], [815, 560], [900, 760], [660, 760]], 34, 46, 2500);
    hedge(560, 830, -20, 470, 96, 25); hedge(575, 830, 1130, 1620, 98, 24); g.fillStyle = "#68793f"; g.fillRect(0, 815, W, 400);
    const path = [[700, 820], [925, 820], [1150, 1210], [480, 1210]]; grass(815, 1230, 84, 36, 15000, (x, y) => Math.abs(x - 812) > 95 + (y - 820) * .62 + R(-25, 25)); dirt(path, 32, 40);
    timber(470, 640, 1140, 634, 40); timber(470, 725, 1140, 731, 40); timber(470, 806, 1140, 802, 36); post(480, 560, 850, 62); post(1130, 555, 855, 62); post(700, 500, 850, 48); post(930, 560, 850, 44);
    timber(640, 868, 985, 860, 46, 34, 52); timber(690, 905, 690, 872, 34); timber(940, 905, 940, 870, 34); timber(655, 765, 960, 772, 38, 34, 51); post(1290, 430, 900, 66, 32, 44, 20); grass(850, 930, 86, 33, 1700, (x) => x > 1130 || x < 600); finish("rgba(255,214,150,.07)"); },
  gate() { seed = 23; sky("#a9b7c2", "#e7e6df", 420, 9); hill(400, 32, "#9aa8a6"); hill(455, 18, "#8c9c78"); soft(1.5, () => { for (const [x, s] of [[70, 300], [260, 250], [1420, 330], [1560, 260]]) tree(x, 560, s, 40, 38); tree(1120, 540, 210, 46, 40); });
    hill(520, 9, "#8a9a5c", 2); grass(520, 800, 76, 45, 11000); dirt([[700, 530], [770, 530], [980, 830], [560, 830]], 36, 50, 3500); wall(-20, 360, 590, 850, 58); wall(1270, 1620, 585, 850, 58); g.fillStyle = "#6f7a45"; g.fillRect(0, 835, W, 400);
    grass(835, 1230, 78, 37, 13000, (x, y) => Math.abs(x - 790) > 270 + (y - 835) * .5 + R(-30, 30)); dirt([[545, 838], [1040, 838], [1290, 1210], [300, 1210]], 33, 43, 13000); soft(8, () => { for (const x of [600, 960]) shape([[x + (x - 790) * -.05, 850], [x + 60, 850], [x + (x - 790) * .8 + 90, 1210], [x + (x - 790) * .8 - 50, 1210]], "rgba(58,44,28,.33)"); });
    for (const y of [560, 625, 690, 755, 815]) timber(425, y, 1190, y + 3, 27, 36, 52, 12); timber(440, 818, 1165, 566, 24, 36, 48, 12); timber(440, 828, 440, 545, 34, 36, 50, 12); timber(1172, 828, 1172, 545, 34, 36, 50, 12); post(385, 470, 875, 78, 34, 42); post(1230, 465, 880, 78, 34, 42);
    g.fillStyle = "#4b4e50"; g.fillRect(1160, 640, 74, 15); g.fillRect(396, 590, 62, 11); g.fillRect(396, 772, 62, 11); grass(845, 910, 80, 35, 1700, (x) => x < 470 || x > 1150); finish("rgba(255,205,150,.09)"); },
  carpark() { seed = 37; sky("#b3bcc3", "#dfe1df", 400, 10); hill(395, 20, "#98a398"); soft(2, () => { for (let x = 30; x < W; x += R(90, 170)) tree(x, 560, R(250, 390), R(70, 105), 29, rnd() < .35); }); hedge(515, 660, -20, 1620, 100, 25, 9000);
    g.fillStyle = grad(0, 650, 0, H, "#8b8a86", "#6d6b67"); g.fillRect(0, 650, W, 560); for (let i = 0; i < 26000; i++) { const t = rnd(), y = 652 + t * 550; g.fillStyle = hsl(R(25, 60), R(2, 10), R(34, 72), .45); g.beginPath(); g.ellipse(R(0, W), y, 1 + t * R(.5, 6), .6 + t * R(.4, 3.4), 0, 0, TAU); g.fill(); }
    soft(5, () => { g.fillStyle = "rgba(170,185,196,.75)"; g.beginPath(); g.ellipse(420, 960, 210, 34, -.04, 0, TAU); g.fill(); g.fillStyle = "rgba(92,100,96,.5)"; g.beginPath(); g.ellipse(430, 951, 150, 13, 0, 0, TAU); g.fill(); });
    const car = (x, y, s, hue, sat, l) => { g.save(); g.translate(x, y); g.scale(s, s); soft(8, () => { g.fillStyle = "rgba(15,15,15,.5)"; g.fillRect(-190, 62, 390, 22); }); g.fillStyle = grad(0, -90, 0, 70, hsl(hue, sat, l + 16), hsl(hue, sat, l - 12)); g.beginPath(); g.moveTo(-200, 60); g.lineTo(-204, 4); g.quadraticCurveTo(-190, -22, -124, -30); g.lineTo(-70, -84); g.quadraticCurveTo(0, -102, 78, -84); g.lineTo(134, -26); g.quadraticCurveTo(196, -20, 202, 8); g.lineTo(202, 60); g.closePath(); g.fill(); g.fillStyle = grad(0, -80, 0, -28, "#9fb0b8", "#33404a"); g.beginPath(); g.moveTo(-104, -30); g.lineTo(-60, -76); g.lineTo(2, -84); g.lineTo(2, -30); g.closePath(); g.moveTo(14, -30); g.lineTo(14, -84); g.lineTo(70, -75); g.lineTo(112, -30); g.closePath(); g.fill(); g.strokeStyle = "rgba(0,0,0,.35)"; g.lineWidth = 2; g.beginPath(); g.moveTo(8, -28); g.lineTo(8, 52); g.stroke(); g.fillStyle = "#c9443a"; g.fillRect(190, -6, 12, 18); g.fillStyle = "#eee6cc"; g.fillRect(-204, -4, 14, 16); for (const wx of [-122, 122]) { g.fillStyle = "#1c1d1f"; g.beginPath(); g.arc(wx, 60, 36, 0, TAU); g.fill(); g.fillStyle = "#a4a7aa"; g.beginPath(); g.arc(wx, 60, 21, 0, TAU); g.fill(); g.fillStyle = "#55585b"; g.beginPath(); g.arc(wx, 60, 6, 0, TAU); g.fill(); } g.restore(); };
    car(330, 690, .8, 212, 32, 38); car(735, 684, .77, 8, 4, 66); g.fillStyle = "#6d7a40"; g.beginPath(); g.moveTo(980, 720); g.quadraticCurveTo(1010, 860, 1330, 1210); g.lineTo(1620, 1210); g.lineTo(1620, 650); g.lineTo(1040, 655); g.closePath(); g.fill();
    grass(665, 1230, 82, 37, 17000, (x, y) => x > 1000 + Math.max(0, y - 720) * .62 + R(-14, 14)); dirt([[1330, 655], [1395, 655], [1470, 860], [1190, 990], [1150, 940], [1330, 830]], 33, 43, 4000);
    for (const [a, b, c, e] of [[1010, 760, 1062, 860], [1078, 890, 1165, 1010], [1185, 1040, 1300, 1180]]) timber(a, b, c, e, 34, 32, 41); post(1265, 385, 900, 72, 33, 46, 20); post(1530, 610, 790, 40); timber(1440, 660, 1620, 664, 22); finish("rgba(190,205,225,.07)"); },
  bridge() { seed = 53; sky("#9db7c6", "#e3e8e2", 330, 5); hill(350, 14, "#7d9071"); soft(3, () => { for (let x = 0; x < W; x += R(60, 120)) tree(x, 590, R(330, 520), R(78, 112), 27); }); soft(1.2, () => { tree(180, 660, 520, 96, 32); tree(1440, 650, 560, 88, 33); }); g.fillStyle = "#59683a"; g.fillRect(0, 580, W, 640); grass(585, 860, 88, 34, 11000);
    const water = [[-20, 800], [600, 745], [1000, 745], [1620, 810], [1620, 1010], [1010, 930], [560, 930], [-20, 1000]]; shape(water, grad(0, 740, 0, 1010, "#6d7f78", "#39483f")); g.save(); g.beginPath(); water.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.clip(); for (let i = 0; i < 1500; i++) { g.fillStyle = hsl(R(90, 200), R(8, 20), R(28, 80), R(.08, .32)); g.beginPath(); g.ellipse(R(0, W), R(745, 1010), R(8, 60), R(.6, 2.6), 0, 0, TAU); g.fill(); } for (let i = 0; i < 26; i++) { const x = R(0, W), y = R(770, 990); g.fillStyle = hsl(40, 8, R(30, 52)); g.beginPath(); g.ellipse(x, y, R(14, 42), R(7, 18), 0, Math.PI, TAU); g.fill(); } g.restore();
    grass(925, 1230, 90, 31, 12000, (x) => x < 520 || x > 1080); shape([[660, 640], [940, 640], [1130, 1215], [470, 1215]], "#2f2a22"); for (let i = 0; i < 25; i++) { const t = Math.pow(i / 25, 1.7), u = Math.pow((i + .82) / 25, 1.7), y = 640 + t * 575, z = 640 + u * 575, l = (k) => 660 - k * 190, r = (k) => 940 + k * 190; shape([[l(t), y], [r(t), y], [r(u), z], [l(u), z]], hsl(34, 13, 45 + R(-6, 7))); for (let j = 0; j < 26; j++) { g.strokeStyle = hsl(34, 12, R(22, 62), .3); g.lineWidth = R(.5, 2); const q = R(y, z), a = R(l(t), r(t)); g.beginPath(); g.moveTo(a, q); g.lineTo(a + R(30, 170), q + R(-1, 1)); g.stroke(); } }
    for (const s of [-1, 1]) { const at = (t, h) => [800 + s * (146 + t * 200), 640 + t * 575 - h * (.36 + t * .95)]; for (const h of [330, 180]) { const [a, b] = at(0, h), [c, e] = at(1, h); shape([[a, b - 6], [c, e - 24], [c, e + 24], [a, b + 7]], grad(a, b, c, e, hsl(34, 15, 56), hsl(34, 15, 41))); } for (const t of [0, .14, .34, .62, .98]) { const [x, foot] = at(t, 0), [, top] = at(t, 360); timber(x, foot + 8, x, top, 17 + t * 38, 34, 45); } }
    post(1290, 520, 1050, 70, 33, 47, 20); grass(1000, 1085, 90, 31, 800, (x) => x > 1180 && x < 1420); finish("rgba(210,225,170,.06)"); },
};
"""
NAMES = {
    "stile": "1-stile",
    "gate": "2-gate",
    "carpark": "3-car-park-corner",
    "bridge": "4-bridge",
}

with sync_playwright() as play:
    browser = play.chromium.launch()
    page = browser.new_page(viewport={"width": 1600, "height": 1200})
    page.set_content("<body style='margin:0'><canvas style='display:block'></canvas>")
    page.add_script_tag(content=DRAW + "\nwindow.scenes = scenes;")
    for scene, name in NAMES.items():
        page.evaluate(f"scenes.{scene}()")
        page.screenshot(path=OUT / f"{name}.jpg", type="jpeg", quality=82)
    browser.close()
