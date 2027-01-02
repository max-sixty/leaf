// Plants seen from above, each in a circle of radius 50.
const leaf = (r0, r1, w, a, fill, rib) => {
  const m = (r0 + r1) / 2 + (r1 - r0) * 0.12;
  return `<g transform="rotate(${a})"><path d="M0 ${-r0}C${w} ${-m + (r1 - r0) * 0.25} ${w} ${-m - (r1 - r0) * 0.3} 0 ${-r1}C${-w} ${-m - (r1 - r0) * 0.3} ${-w} ${-m + (r1 - r0) * 0.25} 0 ${-r0}Z" fill="${fill}"/>${rib ? `<path d="M0 ${-r0}V${-r1 * 0.88}" stroke="${rib}" stroke-width="2.2"/>` : ""}</g>`;
};
const ring = (n, r0, r1, w, fill, rib, off = 0) =>
  Array.from({ length: n }, (_, i) => leaf(r0, r1, w, off + (360 / n) * i, fill, rib)).join("");
const dots = (n, d, r, fill, off = 0) =>
  Array.from({ length: n }, (_, i) => {
    const a = ((off + (360 / n) * i) * Math.PI) / 180;
    return `<circle cx="${(Math.cos(a) * d).toFixed(1)}" cy="${(Math.sin(a) * d).toFixed(1)}" r="${r}" fill="${fill}"/>`;
  }).join("");
const pods = (n, d, len, w, fill, off = 0) =>
  Array.from({ length: n }, (_, i) => `<g transform="rotate(${off + (360 / n) * i}) translate(0 ${-d}) rotate(65)"><rect x="${-len / 2}" y="${-w / 2}" width="${len}" height="${w}" rx="${w / 2}" fill="${fill}"/></g>`).join("");
// [plant, what shows when it is ready to pick]
const ART = {
  tomato: [ring(7, 4, 50, 17, "#4f8a3c", "#86b866") + ring(5, 2, 32, 12, "#6aa64c", "#9cca79", 20), dots(5, 27, 7.5, "#e2402c", 8) + dots(3, 11, 6.5, "#f0623a", 50)],
  courgette: [ring(7, 12, 50, 23, "#3f7d42", "#9cc48b") + ring(4, 4, 28, 14, "#5c9a51", "#b2d49c", 25), pods(3, 17, 24, 8, "#1f5a34", 10) + dots(2, 12, 6, "#f6b62c", 70)],
  cucumber: [ring(8, 8, 50, 18, "#4b8f45", "#a3cc8c") + ring(4, 2, 26, 12, "#67aa55", "", 20), pods(4, 24, 22, 6, "#235f33", 20)],
  bean: [ring(6, 6, 50, 20, "#55974a", "#93c47c") + ring(5, 2, 30, 14, "#73b35c", "", 30), pods(4, 24, 32, 6, "#c4e08a", 15)],
  pea: [ring(6, 6, 50, 17, "#74a86a", "#b2d3a2") + ring(4, 2, 28, 12, "#93c184", "", 30), pods(3, 22, 30, 9, "#cdea94", 15)],
  corn: [ring(6, 2, 50, 7, "#6fa545", "#b9d885") + ring(5, 2, 34, 6, "#8fbf57", "", 30), dots(1, 0, 9, "#f3ce4e") + pods(2, 18, 22, 9, "#f3ce4e", 40)],
  strawberry: [ring(7, 10, 50, 17, "#468a45", "#8fbf7f") + ring(4, 4, 27, 12, "#62a556", "", 30), dots(5, 33, 7, "#d92d3a", 20)],
  lettuce: [ring(8, 6, 50, 21, "#8fc257", "") + ring(7, 4, 38, 17, "#aad66c", "", 22) + ring(5, 0, 24, 12, "#cdea94", "", 8), ""],
  spinach: [ring(8, 6, 50, 15, "#3f8a4a", "#86bd7e") + ring(5, 2, 28, 11, "#59a45c", "", 22), ""],
  chard: [ring(8, 2, 50, 16, "#397a41", "#e0476b") + ring(5, 2, 29, 11, "#529a53", "#f0a63a", 22), ""],
  kale: [ring(9, 6, 50, 15, "#476f62", "#8fb3a2") + ring(7, 4, 36, 13, "#5d8a79", "#a3c4b3", 20) + ring(5, 0, 20, 9, "#82ab97", "", 8), ""],
  broccoli: [ring(8, 10, 50, 16, "#56887a", "#a4c8b8"), dots(6, 9, 7, "#3f8a4a") + dots(1, 0, 8, "#4f9d55")],
  cabbage: [ring(7, 4, 50, 24, "#5f9b83", "#b7d8c6") + `<circle r="22" fill="#a3cfb0"/><path d="M-16-8Q0 4 16-8M-14 8Q0-2 12 12" stroke="#dcefd9" stroke-width="2" fill="none"/>`, ""],
  carrot: [ring(9, 2, 50, 5, "#6bad4a", "") + ring(9, 2, 36, 5, "#8cc862", "", 20), dots(1, 0, 11, "#f0812c")],
  beetroot: [ring(7, 4, 50, 13, "#4b8a46", "#c4325f"), dots(1, 0, 13, "#a3234f")],
  onion: [ring(6, 2, 50, 5.5, "#7aa96b", ""), dots(1, 0, 14, "#e3b257")],
  leek: [ring(7, 2, 50, 8, "#5f958a", "#a4ccc0"), dots(1, 0, 11, "#e6f0d8")],
  potato: [ring(7, 6, 50, 19, "#4a8048", "#8ab57d") + ring(5, 2, 30, 13, "#649a58", "", 25), dots(3, 14, 4.5, "#f3eefb", 20)],
};
export const defs = (p) => Object.entries(ART).map(([k, [a, b]]) =>
  `<g id="${p}-art-${k}">${a}</g><g id="${p}-art-${k}-ready">${a}${b}</g>`).join("");
export const icon = (k) => `<svg class="ico" viewBox="-52 -52 104 104" aria-hidden="true">${ART[k].join("")}</svg>`;
