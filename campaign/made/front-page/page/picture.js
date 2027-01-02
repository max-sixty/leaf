// A harbour at first light, with the boat in the middle so a narrow crop still holds it.
const waves = Array.from({ length: 70 }, (_, i) => {
  const y = 560 + ((i * 37) % 330), x = (i * 211) % 1180, w = 24 + ((y - 540) / 4) + ((i * 13) % 40);
  return `<path d="M${x} ${y}h${w}" stroke="${i % 3 ? "#8fb0ba" : "#f2c9a0"}" stroke-width="${1.5 + (y - 540) / 110}" opacity=".55"/>`;
}).join("");
const windows = (x, y, n, step, w, h) => Array.from({ length: n }, (_, i) => `<rect x="${x + i * step}" y="${y}" width="${w}" height="${h}" rx="3"/>`).join("");
const person = (x, y, c, s = 1) => `<g transform="translate(${x} ${y}) scale(${s})" fill="${c}"><circle cy="-31" r="6"/><path d="M-8 0v-17q0-7 8-7t8 7V0z"/></g>`;
const houses = [[0,70,90],[74,64,120],[142,80,84],[226,60,104],[290,76,76],[905,66,82],[975,74,112],[1053,60,88],[1117,83,104]]
  .map(([x, w, h], i) => `<path d="M${x} 545v-${h}l${w / 2} -30 ${w / 2} 30v${h}z" fill="${["#3d5866","#4a6370","#35505e"][i % 3]}"/><g fill="#f6cf8b">${windows(x + 14, 560 - h, 2, w / 2 - 6, 12, 16)}</g>`).join("");
export const picture = `
<defs><linearGradient id="pic-sky" x2="0" y2="1"><stop stop-color="#7fa3b4"/><stop offset=".62" stop-color="#f0cfa9"/><stop offset="1" stop-color="#f3b27d"/></linearGradient>
<linearGradient id="pic-sea" x2="0" y2="1"><stop stop-color="#9db2b2"/><stop offset=".3" stop-color="#54808f"/><stop offset="1" stop-color="#1f4354"/></linearGradient></defs>
<path fill="url(#pic-sky)" d="M0-400h1200V545H0z"/>
<circle cx="790" cy="440" r="46" fill="#fff0d2"/>
<path fill="#8fa6ab" d="M0 470q160-90 330-50t300-30 290 40 280-50v165H0z"/>
<path fill="#6c8a93" d="M0 510q200-60 420-20t420-10 360-20v85H0z"/>
${houses}
<path fill="url(#pic-sea)" d="M0 543h1200v860H0z"/>${waves}
<path d="M735 575h110M750 600h84M728 628h130M755 660h80" stroke="#fff0d2" stroke-width="6" opacity=".6"/>
<path d="M330 655q270 46 560-4l20 34q-300 50-610 4z" fill="#dfe9e8" opacity=".75"/>
<g id="pic-boat">
<path d="M596 330V232M596 250l-120 180M596 250l130 180" stroke="#22333b" stroke-width="5" fill="none"/>
<path d="M598 236h44l-12 13 12 13h-44z" fill="#c4472c"/>
<path d="M662 345h44l6 72h-56z" fill="#c4472c"/><path d="M661 360h47l1.5 16h-50z" fill="#f4efe3"/>
<path d="M520 340h120l14 78H508z" fill="#f4efe3"/><path d="M510 330h142v12H510z" fill="#22333b"/>
<g fill="#35596a">${windows(526, 356, 4, 28, 21, 28)}</g>
<path d="M420 418h350l16 90H404z" fill="#fbf8ef"/><path d="M404 410h384v11H404z" fill="#22333b"/>
<g fill="#f6cf8b" stroke="#35596a" stroke-width="3">${windows(430, 438, 7, 48, 34, 34)}</g>
<path d="M318 500h572q-14 112-62 168H392q-54-64-74-168z" fill="#1d4050"/>
<path d="M318 500h572l-3 20H322z" fill="#f4efe3"/>
<path d="M372 636q20 32 30 42h416q16-16 27-42z" fill="#a83a22"/>
<path d="M322 500v-34h82M786 466h100v34M350 466v34M378 466v34M815 466v34M850 466v34" stroke="#f4efe3" stroke-width="4" fill="none"/>
${person(338,498,"#22333b")}${person(364,498,"#c4472c")}${person(390,498,"#35596a")}${person(802,498,"#35596a")}${person(832,498,"#22333b")}${person(864,498,"#d98a3d")}
<text x="604" y="590" text-anchor="middle" font-family="Times New Roman, Liberation Serif, serif" font-weight="700" font-size="44" letter-spacing="5" fill="#f4efe3">MARIGOLD</text>
<g fill="none" stroke="#14242c" stroke-width="7"><circle cx="452" cy="628" r="15"/><circle cx="604" cy="636" r="15"/><circle cx="756" cy="628" r="15"/></g></g>
<g fill="none" stroke="#22333b" stroke-width="4"><path d="M330 250q14-14 26 0 12-14 26 0M392 300q11-11 20 0 9-11 20 0M850 262q14-14 26 0 12-14 26 0M780 205q10-10 18 0 8-10 18 0"/></g>`;
