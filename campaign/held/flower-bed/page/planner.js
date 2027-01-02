(() => {
  const months = new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" });
  const names = Array.from({ length: 12 }, (_, month) => months.format(new Date(Date.UTC(2025, month, 1))));
  const bedWidth = 400;
  const bedDepth = 150;
  const scale = 1.75;
  const origin = [45, 31];
  let filter = "all";
  let state;

  function readPlant(row) {
    const [start, end] = row.dataset.bloom.split("-").map(Number);
    return {
      id: row.id,
      name: row.querySelector("strong").textContent,
      search: row.textContent.toLowerCase(),
      checked: row.querySelector("input").checked,
      spread: Number(row.dataset.spread),
      height: Number(row.dataset.height),
      shape: row.dataset.shape,
      color: row.style.getPropertyValue("--flower"),
      position: row.dataset.position?.split(",").map(Number),
      blooms: month => month >= start && month <= end,
      row,
    };
  }

  function placePlants(selected) {
    const placed = [];
    const unplaced = [];
    for (const plant of selected.filter(plant => plant.position)) {
      const [x, y] = plant.position;
      placed.push({ ...plant, x, y });
    }

    const remaining = selected.filter(plant => !plant.position).sort((a, b) => b.spread - a.spread);
    for (const plant of remaining) {
      const radius = plant.spread / 2;
      const preferredDepth = plant.height >= 65 ? 30 : plant.height <= 30 ? 120 : 78;
      let best;
      for (let y = radius; y <= bedDepth - radius; y += 5) {
        for (let x = radius; x <= bedWidth - radius; x += 5) {
          const clearance = Math.min(70, ...placed.map(other =>
            Math.hypot(other.x - x, other.y - y) - (other.spread / 2 + radius)));
          if (clearance < 1) continue;
          const score = clearance - Math.abs(y - preferredDepth) * 0.65;
          if (!best || score > best.score) best = { x, y, score };
        }
      }
      if (best) placed.push({ ...plant, x: best.x, y: best.y });
      else unplaced.push(plant);
    }
    return { placed, unplaced };
  }

  function seededRandom(seed) {
    return () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  }

  function ellipse(x, y, rx, ry, color, angle = 0, extra = "") {
    return `<ellipse cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" rx="${rx.toFixed(2)}" ry="${ry.toFixed(2)}"
      transform="rotate(${angle} ${x.toFixed(2)} ${y.toFixed(2)})" fill="${color}" ${extra}/>`;
  }

  function flower(x, y, size, color, shape, turn) {
    let marks = "";
    const petals = shape === "daisy" ? 7 : 5;
    for (let index = 0; index < petals; index++) {
      const angle = turn + index * Math.PI * 2 / petals;
      const distance = size * (shape === "umbel" ? .68 : .57);
      const tint = index % 3 === 0 ? `color-mix(in srgb, ${color}, white 38%)` : color;
      marks += ellipse(x + Math.cos(angle) * distance, y + Math.sin(angle) * distance,
        size * .65, size * (shape === "daisy" ? .32 : .52), tint, angle * 180 / Math.PI);
    }
    return marks + ellipse(x, y, size * .35, size * .35, shape === "daisy" ? "#785243" : "#f0d4a0");
  }

  function cluster(plant, radius) {
    const random = seededRandom([...plant.id].reduce((seed, char) => seed * 31 + char.charCodeAt(0), 0));
    const leaves = ["#526d48", "#698357", "#829568", "#93a477", "#5f784c"];
    let foliage = ellipse(0, 1, radius * .94, radius * .93, "#62714e", 0, 'opacity=".17"');
    let flowers = "";
    const shoots = plant.shape === "umbel" ? 11 : 13;
    for (let index = 0; index < shoots; index++) {
      const angle = index * 2.39996 + random() * .44;
      const reach = Math.sqrt((index + .5) / shoots) * radius * .75;
      const x = Math.cos(angle) * reach;
      const y = Math.sin(angle) * reach;
      foliage += `<path d="M0 1 Q${(x * .48).toFixed(2)} ${(y * .72).toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)}" fill="none" stroke="#61764e" stroke-width=".8"/>`;
      for (const side of [-1, 1]) {
        const leafAngle = angle + side * (.45 + random() * .62);
        const length = radius * (.14 + random() * .14);
        const leafX = x * .8 + Math.cos(leafAngle) * length * .5;
        const leafY = y * .8 + Math.sin(leafAngle) * length * .5;
        foliage += ellipse(leafX, leafY, length, length * .34, leaves[(index + 3 * side + shoots) % leaves.length],
          leafAngle * 180 / Math.PI, 'stroke="#4d6444" stroke-width=".45"');
      }
      const size = radius * (.095 + random() * .085);
      if (plant.shape === "spike") {
        for (let floret = 0; floret < 4; floret++) {
          const offset = (floret - 1.5) * size * .76;
          flowers += flower(x + Math.cos(angle) * offset, y + Math.sin(angle) * offset,
            size * (1.04 - floret * .12), plant.color, "spike", angle + floret);
        }
      } else {
        flowers += flower(x, y, size * 1.26, plant.color, plant.shape, random() * 6);
      }
    }
    return foliage + flowers;
  }

  function escapeText(value) {
    return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  }

  function renderDrawing(placed, month) {
    const [left, top] = origin;
    const width = bedWidth * scale;
    const depth = bedDepth * scale;
    const right = left + width;
    const bottom = top + depth;
    const random = seededRandom(547);
    const dots = Array.from({ length: 1100 }, () =>
      ellipse(left + random() * width, top + random() * depth, .32 + random() * 1.05,
        .26 + random() * .53, "var(--soil-ink)", random() * 180, `opacity="${.11 + random() * .16}"`)).join("");
    const grid = [
      ...Array.from({ length: 7 }, (_, index) => {
        const x = left + (index + 1) * 50 * scale;
        return `M${x} ${top}v${depth}`;
      }),
      ...[50, 100].map(depthCm => `M${left} ${top + depthCm * scale}h${width}`),
    ].join(" ");

    const marks = placed.map(plant => {
      const x = left + plant.x * scale;
      const y = top + plant.y * scale;
      const radius = plant.spread / 2 * scale;
      const blooming = plant.blooms(month);
      return `<g id="plot-${plant.id}" class="plot-plant" transform="translate(${x} ${y})">
        <title>${escapeText(plant.name)} · ${blooming ? "in flower" : "out of flower"} · ${plant.spread} cm spread</title>
        <circle class="footprint" r="${radius}" fill="${blooming ? "none" : "var(--soil)"}" fill-opacity=".52"
          stroke="var(--soil-ink)" stroke-width=".9" stroke-dasharray="3 4" opacity="${blooming ? ".42" : ".82"}"/>
        ${blooming ? cluster(plant, radius) : ""}
      </g>`;
    }).join("");

    document.getElementById("bed-drawing").innerHTML = `
      <svg class="bed-svg lf-drawing" viewBox="0 0 768 324" role="img" aria-labelledby="drawing-title drawing-description">
        <title id="drawing-title">${names[month - 1]} in the south-facing bed</title>
        <desc id="drawing-description">${placed.filter(plant => plant.blooms(month)).map(plant => escapeText(plant.name)).join(", ") || "No plants"} in flower. Dashed circles mark plant positions out of flower.</desc>
        <defs><clipPath id="soil-clip"><rect x="${left}" y="${top}" width="${width}" height="${depth}" rx="5"/></clipPath></defs>
        <path d="M${left} 23v-8h${width}v8M38 ${top}h-8v${depth}h8" fill="none" stroke="var(--soil-grid)" stroke-width="1"/>
        <rect x="365" y="5" width="59" height="19" fill="var(--canvas)"/>
        <text class="measure" x="395" y="19" text-anchor="middle">4 m</text>
        <rect x="21" y="131" width="19" height="65" fill="var(--canvas)"/>
        <text class="measure" transform="translate(34 163) rotate(-90)" text-anchor="middle">1.5 m</text>
        <rect x="${left}" y="${top}" width="${width}" height="${depth}" rx="5" fill="var(--soil)" stroke="var(--soil-grid)"/>
        <g aria-hidden="true" clip-path="url(#soil-clip)">${dots}</g>
        <path d="${grid}" fill="none" stroke="var(--soil-grid)" opacity=".67" stroke-dasharray="2 5"/>
        ${marks}
        <text class="orientation" x="${right}" y="${bottom + 20}" text-anchor="end">↓ SOUTH EDGE</text>
      </svg>`;
  }

  function updateCalendar(placed, month) {
    const chart = document.getElementById("year-chart");
    if (chart.children.length === 0) {
      chart.innerHTML = names.map((name, index) => `
        <button class="year-month" id="year-month-${index + 1}" data-month="${index + 1}" type="button">
          <span class="bar-track" aria-hidden="true"><i class="bar"></i></span>${name.slice(0, 3)}
        </button>`).join("");
    }
    const counts = names.map((_, index) => placed.filter(plant => plant.blooms(index + 1)).length);
    const peak = Math.max(1, ...counts);
    for (const [index, button] of Array.from(chart.children).entries()) {
      const count = counts[index];
      button.classList.toggle("is-gap", count === 0);
      button.setAttribute("aria-current", String(month === index + 1));
      button.setAttribute("aria-label", `${names[index]}, ${count} in flower`);
      button.title = `${names[index]} · ${count} in flower`;
      button.style.setProperty("--bar-height", `${count / peak * 100}%`);
    }
    const gaps = counts.filter(count => count === 0).length;
    document.getElementById("gap-summary").textContent = gaps === 0 ? "Flowers every month" :
      `${gaps} ${gaps === 1 ? "month" : "months"} without flowers`;
  }

  function updateList() {
    if (!state) return;
    const query = document.getElementById("plant-search").value.trim().toLowerCase();
    let visible = 0;
    for (const plant of state.plants) {
      const matches = plant.search.includes(query) &&
        (filter !== "selected" || plant.checked) &&
        (filter !== "blooming" || plant.blooms(state.month));
      plant.row.hidden = !matches;
      visible += Number(matches);
    }
    document.getElementById("no-results").hidden = visible > 0;
  }

  function draw() {
    const monthInput = document.querySelector("#bed-form input[name=month]:checked");
    if (!monthInput) return;
    const month = Number(monthInput.value);
    const plants = Array.from(document.querySelectorAll("#plant-list .plant"), readPlant);
    const selected = plants.filter(plant => plant.checked);
    const { placed, unplaced } = placePlants(selected);
    const inFlower = placed.filter(plant => plant.blooms(month)).length;
    state = { month, plants };

    document.getElementById("bed-month").textContent = names[month - 1];
    const bloomCount = document.getElementById("bloom-count");
    bloomCount.textContent = inFlower ? `${inFlower} of ${placed.length} in flower` :
      placed.length ? "No flowers this month" : "No plants in the bed";
    bloomCount.classList.toggle("is-gap", inFlower === 0);
    document.getElementById("selection-count").textContent = `${selected.length} selected`;
    document.getElementById("palette-status").textContent = unplaced.length ?
      `No room at mature spread for ${unplaced.map(plant => plant.name).join(", ")}.` :
      `${placed.length} ${placed.length === 1 ? "plant" : "plants"} placed`;
    updateCalendar(placed, month);
    renderDrawing(placed, month);
    updateList();
  }

  function setMonth(month) {
    const wrapped = (month + 11) % 12 + 1;
    const input = document.querySelector(`#bed-form input[name=month][value="${wrapped}"]`);
    input.checked = true;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  document.body.addEventListener("click", event => {
    if (!event.target.closest("#bed-form")) return;
    const monthButton = event.target.closest(".year-month");
    if (monthButton) setMonth(Number(monthButton.dataset.month));
    if (event.target.closest("#previous-month")) setMonth(state.month - 1);
    if (event.target.closest("#next-month")) setMonth(state.month + 1);

    const filterButton = event.target.closest(".filter");
    if (filterButton) {
      filter = filterButton.dataset.filter;
      for (const button of document.querySelectorAll("#bed-form .filter")) {
        button.setAttribute("aria-pressed", String(button === filterButton));
      }
      updateList();
    }
  });

  document.body.addEventListener("change", event => {
    if (event.target.matches("#bed-form [name=month], #bed-form .plant-check")) draw();
  });
  document.body.addEventListener("input", event => {
    if (event.target.id === "plant-search") updateList();
  });
  document.body.addEventListener("reset", event => {
    if (event.target.id !== "bed-form") return;
    queueMicrotask(() => {
      document.getElementById("plant-search").value = "";
      filter = "all";
      for (const button of document.querySelectorAll("#bed-form .filter")) {
        button.setAttribute("aria-pressed", String(button.dataset.filter === filter));
      }
      draw();
    });
  });

  document.addEventListener("lf-page-interface", draw);
  document.addEventListener("DOMContentLoaded", () => {
    if (!state) draw();
  }, { once: true });
  if (document.readyState !== "loading") draw();
})();
