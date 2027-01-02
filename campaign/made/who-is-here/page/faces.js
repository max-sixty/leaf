// name, background, skin, hair color, hair style, top
const PEOPLE = [
  ["Ana", "#f6c9a8", "#e8b08c", "#3b2417", "long", "#2f6f73"],
  ["Jonas", "#b9d6f2", "#f2cfb5", "#c98f3c", "short", "#37486b"],
  ["Priya", "#f3b9c6", "#b97a52", "#1f1715", "bun", "#8a2f52"],
  ["Kwame", "#cfe3b4", "#6f4630", "#17110f", "crop", "#c9702c"],
  ["Mei", "#d6c8f0", "#f0c8a4", "#1b1b22", "bob", "#4d3f8f"],
  ["Tom", "#f4dd9c", "#f0c3a6", "#8b4a26", "beard", "#3d5a3a"],
  ["Leila", "#b7e0d8", "#d39e76", "#4a2b1d", "curly", "#a33b32"],
  ["Oskar", "#e3cdbb", "#f5d6c1", "#b9b4ae", "short", "#27333f"],
  ["Ngozi", "#f2c08c", "#5f3b28", "#15100e", "curly", "#1f6b8a"],
  ["Ravi", "#c4cff5", "#a86c45", "#1c1513", "beard", "#b08a1e"],
  ["Elin", "#cbe8ee", "#f6d9c6", "#e0b65c", "long", "#8c4a6b"],
  ["Diego", "#e6d0f0", "#cf9468", "#2a1b14", "crop", "#2d7a4f"],
  ["Hana", "#f7d0c0", "#efc6a0", "#5a2f22", "bun", "#34598f"],
  ["Sam", "#d3dcc6", "#8f5d40", "#2b1d18", "bob", "#7a3a22"],
];
const cap = '<path d="M11 19c-1-9 4-13 9-13s10 4 9 13c-1-4-3-6-5-7-4 1-8 1-10 0-2 2-3 4-3 7z"/>';
const BACK = {
  long: '<path d="M9 33V17C9 9 14 5 20 5s11 4 11 12v16z"/>',
  bob: '<path d="M9 26V16C9 9 14 5 20 5s11 4 11 11v10z"/>',
  bun: '<circle cx="20" cy="5" r="4"/>',
  curly: '<circle cx="12" cy="13" r="5"/><circle cx="28" cy="13" r="5"/><circle cx="16" cy="8" r="5"/><circle cx="24" cy="8" r="5"/><circle cx="10" cy="19" r="4"/><circle cx="30" cy="19" r="4"/>',
};
const FRONT = {
  long: cap, bob: '<path d="M11 18V14c1-6 5-8 9-8s8 2 9 8v4c-3-3-6-4-9-4s-6 1-9 4z"/>', bun: cap, short: cap,
  curly: '<path d="M11 17c0-7 4-10 9-10s9 3 9 10c-3-4-6-5-9-5s-6 1-9 5z"/>',
  crop: '<path d="M11.500 16c0-6 4-9 8.500-9s8.500 3 8.500 9c-2-3-5-4-8.500-4s-6.500 1-8.500 4z"/>',
  beard: cap + '<path d="M11.500 20c0 8 4 11 8.500 11s8.500-3 8.500-11c-1 3-4 4-8.500 4s-7.500-1-8.500-4z"/>',
};
const portrait = ([, bg, skin, hair, style, top]) => `<svg viewBox="0 0 40 40" aria-hidden="true">
<rect width="40" height="40" fill="${bg}"/><g fill="${hair}">${BACK[style] ?? ""}</g>
<path d="M5 42c0-8 7-11 15-11s15 3 15 11z" fill="${top}"/><path d="M16.500 26h7v6a3.500 3.500 0 0 1-7 0z" fill="${skin}"/>
<ellipse cx="20" cy="19.500" rx="8.500" ry="10" fill="${skin}"/><g fill="${hair}">${FRONT[style]}</g>
<g fill="#1d1613"><circle cx="16.700" cy="19.500" r="1.100"/><circle cx="23.300" cy="19.500" r="1.100"/></g>
<path d="M17 24.500q3 2.300 6 0" fill="none" stroke="${style === "beard" ? "#fff" : "#1d1613"}" stroke-width="1.100" stroke-linecap="round"/></svg>`;
const DOTS = '<span class="dots"><i></i><i></i><i></i></span>';
const names = (list) =>
  list.length > 2 ? `${list.length} people are typing`
  : list.length === 2 ? `${list[0]} and ${list[1]} are typing`
  : `${list[0]} is typing`;

const host = () => document.getElementById("faces");
const read = (name) => host().getAttribute(`data-lf-playground-field-${name}`);

function build() {
  for (const mini of document.querySelectorAll("#set-typing .mini")) {
    if (mini.firstChild) continue;
    mini.innerHTML = `<span class="face" data-typing>${portrait(PEOPLE[0])}${DOTS}</span><span class="say">Ana…</span>`;
  }
  for (const figure of document.querySelectorAll("#stage figure")) {
    const row = figure.querySelector(".row");
    if (row.firstChild) continue;
    row.innerHTML = PEOPLE.slice(0, +figure.dataset.people).map((person, i) =>
      `<span class="face" id="${figure.id}-${person[0].toLowerCase()}" role="img" aria-label="${person[0]}" title="${person[0]}">${portrait(person)}${DOTS}</span>`,
    ).join("") + `<span class="face count" id="${figure.id}-count" hidden><span class="n"></span>${DOTS}</span>`;
  }
}

function draw() {
  const size = +read("size"), max = +read("max"), typers = read("typers");
  const step = size * (1 - read("overlap") / 100);
  for (const figure of document.querySelectorAll("#stage figure")) {
    const row = figure.querySelector(".row");
    const faces = [...row.querySelectorAll(".face:not(.count)")];
    const count = row.querySelector(".count");
    const total = faces.length;
    let shown = Math.min(max, total);
    // A narrow bar holds fewer faces than asked for; the count takes the rest.
    const width = () => size + (shown - 1) * step +
      (shown < total ? step + Math.max(0, 34 - size) : 0) + 6;
    while (shown > 1 && width() > row.clientWidth) shown--;
    const cut = shown < Math.min(max, total);

    const typing = new Set(
      typers === "none" ? []
      : typers === "several" ? [0, 1, total - 1]
      : typers === "hidden" && shown < total ? [total - 2]
      : [total > 2 ? 1 : 0]);
    faces.forEach((face, i) => {
      face.hidden = i >= shown;
      face.toggleAttribute("data-typing", typing.has(i));
    });
    count.hidden = shown === total;
    count.toggleAttribute("data-typing", [...typing].some((i) => i >= shown));
    count.firstChild.textContent = `+${total - shown}`;
    count.title = `${total - shown} more`;

    const who = [...typing].map((i) => PEOPLE[i][0]);
    const behind = [...typing].filter((i) => i >= shown).map((i) => PEOPLE[i][0]);
    const words = read("typing") === "words" && who.length > 0;
    const status = figure.querySelector(".status");
    status.textContent = words ? names(who) : "Saved";
    status.toggleAttribute("data-typing", words);

    const note = [];
    if (cut) note.push(`Only ${shown} of the ${Math.min(max, total)} faces you set fit here.`);
    note.push(
      !who.length ? "Nobody is typing."
      : behind.length && !words ? `${names(who)}. ${behind[0]} is in the +${total - shown}, so the count shows it.`
      : `${names(who)}.`);
    figure.querySelector(".note").textContent = note.join(" ");
  }
}

const settings = new MutationObserver(draw);
const widths = new ResizeObserver(draw);
document.addEventListener("lf-page-interface", () => {
  build();
  settings.observe(host(), { attributes: true });
  for (const row of document.querySelectorAll("#stage .row")) widths.observe(row);
  draw();
});
