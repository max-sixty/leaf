// Everyone's hours with the picks made so far: the table under the cards, and a line on
// each person who has already been given another gap in the same week.
const { gaps, staff } = {
  gaps: {
    g1: {
      week: 0,
      hours: 5,
      day: "Monday 4",
    },
    g2: {
      week: 0,
      hours: 4,
      day: "Tuesday 5",
    },
    g3: {
      week: 0,
      hours: 4,
      day: "Friday 8",
    },
    g4: {
      week: 1,
      hours: 4,
      day: "Tuesday 12",
    },
    g5: {
      week: 1,
      hours: 4,
      day: "Thursday 14",
    },
    g6: {
      week: 2,
      hours: 4,
      day: "Monday 18",
    },
    g7: {
      week: 2,
      hours: 5,
      day: "Wednesday 20",
    },
    g8: {
      week: 2,
      hours: 4,
      day: "Thursday 21",
    },
    g9: {
      week: 2,
      hours: 4,
      day: "Saturday 23",
    },
    g10: {
      week: 3,
      hours: 5,
      day: "Tuesday 26",
    },
    g11: {
      week: 3,
      hours: 4,
      day: "Wednesday 27",
    },
    g12: {
      week: 3,
      hours: 5,
      day: "Friday 29",
    },
  },
  staff: [
    {
      name: "Dr Nwosu",
      slug: "nwosu",
      role: "doc",
      usual: 24,
      weeks: [24, 24, 32, 24],
    },
    {
      name: "Dr Brightwell",
      slug: "brightwell",
      role: "doc",
      usual: 16,
      weeks: [8, 16, 16, 16],
    },
    {
      name: "Dr Zielinski",
      slug: "zielinski",
      role: "doc",
      usual: 24,
      weeks: [24, 24, 0, 24],
    },
    {
      name: "Dr Raman",
      slug: "raman",
      role: "doc",
      usual: 20,
      weeks: [24, 20, 24, 20],
    },
    {
      name: "Dr Pugh",
      slug: "pugh",
      role: "doc",
      usual: 20,
      weeks: [20, 12, 20, 20],
    },
    {
      name: "Dr Farouk",
      slug: "farouk",
      role: "doc",
      usual: 16,
      weeks: [16, 20, 20, 16],
    },
    {
      name: "Carol",
      slug: "carol",
      role: "nurse",
      usual: 24,
      weeks: [24, 16, 24, 24],
    },
    {
      name: "Dean",
      slug: "dean",
      role: "nurse",
      usual: 24,
      weeks: [24, 24, 24, 24],
    },
    {
      name: "Siobhan",
      slug: "siobhan",
      role: "nurse",
      usual: 16,
      weeks: [12, 16, 16, 16],
    },
    {
      name: "Mei",
      slug: "mei",
      role: "nurse",
      usual: 16,
      weeks: [16, 20, 16, 12],
    },
    {
      name: "Janet",
      slug: "janet",
      role: "desk",
      usual: 25,
      weeks: [15, 25, 25, 30],
    },
    {
      name: "Kyle",
      slug: "kyle",
      role: "desk",
      usual: 25,
      weeks: [25, 25, 20, 0],
    },
    {
      name: "Nasreen",
      slug: "nasreen",
      role: "desk",
      usual: 25,
      weeks: [25, 25, 25, 30],
    },
    {
      name: "Paula",
      slug: "paula",
      role: "desk",
      usual: 25,
      weeks: [30, 25, 25, 30],
    },
    {
      name: "Rory",
      slug: "rory",
      role: "desk",
      usual: 25,
      weeks: [25, 25, 20, 25],
    },
  ],
};

const say = (node, text) => {
  if (node && node.textContent !== text) node.textContent = text;
};

function picks() {
  const by = {};
  for (const option of document.querySelectorAll("#gaps lf-option[selected][id]")) {
    const [gap, who] = option.id.split("-");
    (by[who] ??= []).push(gap);
  }
  return by;
}

function draw() {
  const by = picks();
  const rows = document.getElementById("hours-rows");
  if (!rows) return;
  if (!rows.children.length)
    for (const p of staff) {
      const row = rows.insertRow();
      row.id = `hours-${p.slug}`;
      const name = document.createElement("th");
      name.scope = "row";
      name.textContent = p.name;
      row.append(name);
      for (let i = 0; i < 5; i++) row.insertCell();
    }
  for (const p of staff) {
    const mine = by[p.slug] ?? [];
    const cells = document.getElementById(`hours-${p.slug}`).cells;
    say(cells[1], String(p.usual));
    p.weeks.forEach((base, week) => {
      const extra = mine
        .filter((g) => gaps[g].week === week)
        .reduce((sum, g) => sum + gaps[g].hours, 0);
      const cell = cells[week + 2];
      say(cell, String(base + extra));
      cell.classList.toggle("over", base + extra > p.usual);
    });
    for (const [id, gap] of Object.entries(gaps)) {
      const others = mine.filter((g) => g !== id && gaps[g].week === gap.week);
      const total =
        p.weeks[gap.week] + gap.hours + others.reduce((s, g) => s + gaps[g].hours, 0);
      say(
        document.getElementById(`${id}-${p.slug}-plus`),
        others.length
          ? `You’ve also picked ${p.name} for ${others.map((g) => gaps[g].day).join(" and ")}, so with this one the week comes to ${total} hours.`
          : "",
      );
    }
  }
}

const watch = new MutationObserver(draw);
document.addEventListener("lf-page-interface", () => {
  watch.observe(document.getElementById("gaps"), {
    subtree: true,
    childList: true,
    attributeFilter: ["selected"],
  });
  draw();
});
