const YEARS = 10;
const pounds = new Intl.NumberFormat("en-GB", {
  style: "currency", currency: "GBP", maximumFractionDigits: 0,
});
const compactPounds = new Intl.NumberFormat("en-GB", {
  style: "currency", currency: "GBP", notation: "compact", maximumFractionDigits: 1,
});
const byId = (id) => document.getElementById(id);
const money = (value) => pounds.format(Math.round(value) || 0);

function project(a) {
  const deposit = a.price * a.deposit / 100;
  const upfront = deposit + a.buying_costs;
  const monthlyRate = a.mortgage_rate / 1200;
  const months = a.term * 12;
  const savingsRate = a.bank_rate / 100;
  const saleFraction = 1 - a.selling_costs / 100;
  const occupiedFraction = (52 - a.empty_weeks) / 52;
  const rent = a.rent * 12 * occupiedFraction;
  let mortgage = a.price - deposit;
  const payment = monthlyRate === 0
    ? mortgage / months
    : mortgage * monthlyRate / -Math.expm1(-months * Math.log1p(monthlyRate));
  let bank = upfront;
  let savedRent = 0;
  const rows = [];

  for (let year = 1; year <= YEARS; year++) {
    let paid = 0;
    for (let month = 1; month <= 12 && mortgage > 0; month++) {
      const balanceWithInterest = mortgage * (1 + monthlyRate);
      const finalPayment = (year - 1) * 12 + month === months;
      const installment = finalPayment ? balanceWithInterest : Math.min(payment, balanceWithInterest);
      mortgage = balanceWithInterest - installment;
      paid += installment;
    }
    const cashflow = rent - a.repairs - a.running_costs - paid;
    savedRent = savedRent * (1 + savingsRate) + Math.max(0, cashflow);
    bank = bank * (1 + savingsRate) + Math.max(0, -cashflow);
    const sale = a.price * (1 + a.growth / 100) ** year;
    const flat = sale * saleFraction - mortgage + savedRent;
    rows.push({ year, flat, bank, cashflow, mortgage });
  }
  return { rows, upfront, payment };
}

function svgElement(name, attributes, content) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (content !== undefined) node.textContent = content;
  return node;
}

function drawChart(rows) {
  const plot = byId("plot");
  if (!rows || plot.clientWidth === 0) return;
  const width = plot.clientWidth;
  const height = 199;
  const top = 12;
  const bottom = 173;
  const values = rows.flatMap(({ flat, bank }) => [flat, bank]);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const roughStep = Math.max(1, (high - low) / 4);
  const unit = 10 ** Math.floor(Math.log10(roughStep));
  const step = [1, 2, 2.5, 5, 10].find((n) => n * unit >= roughStep) * unit;
  const floor = Math.floor((low === high ? low - step : low) / step) * step;
  const ceiling = Math.ceil((low === high ? high + step : high) / step) * step;
  const left = Math.max(52, 10 + 7 * Math.max(
    compactPounds.format(floor).length, compactPounds.format(ceiling).length,
  ));
  const x = (year) => left + (year - 1) * (width - left - 14) / (YEARS - 1);
  const y = (value) => bottom - (value - floor) * (bottom - top) / (ceiling - floor);
  const svg = svgElement("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": "Projected value of buy to let and bank savings for years 1 to 10. Exact figures are in the year-by-year table.",
  });

  for (let tick = 0; tick <= Math.round((ceiling - floor) / step); tick++) {
    const value = floor + tick * step;
    const position = y(value);
    svg.append(
      svgElement("line", { x1: left, y1: position, x2: width - 10, y2: position, class: "plot-grid" }),
      svgElement("text", { x: left - 8, y: position + 4, "text-anchor": "end", class: "plot-label" }, compactPounds.format(value)),
    );
  }
  for (const { year } of rows) {
    if (width < 420 && ![1, 3, 5, 7, 10].includes(year)) continue;
    svg.append(svgElement("text", {
      x: x(year), y: 193, "text-anchor": "middle", class: "plot-label",
    }, year === 1 ? "Yr 1" : year));
  }
  for (const [series, label] of [["bank", "Keep in bank"], ["flat", "Buy to let"]]) {
    const line = svgElement("polyline", {
      points: rows.map((row) => `${x(row.year)},${y(row[series])}`).join(" "),
      fill: "none", "stroke-width": 2.5, "stroke-linecap": "round",
      "stroke-linejoin": "round", class: `plot-${series}`,
    });
    if (series === "bank") line.setAttribute("stroke-dasharray", "6 5");
    svg.append(line);
    for (const row of rows) {
      const dot = svgElement("circle", {
        id: `${series}-point-${row.year}`, cx: x(row.year), cy: y(row[series]),
        r: row.year === YEARS ? 4.7 : 3.1, "stroke-width": 1.5, class: `plot-${series}-circle`,
      });
      dot.append(svgElement("title", {}, `Year ${row.year} · ${label} · ${money(row[series])}`));
      svg.append(dot);
    }
  }
  plot.replaceChildren(svg);
}

function drawRows(rows) {
  const tableRows = rows.map((row) => {
    const tr = document.createElement("tr");
    tr.id = `year-${row.year}`;
    const year = document.createElement("th");
    year.scope = "row";
    year.textContent = row.year;
    tr.append(year);
    for (const value of [row.cashflow, row.mortgage, row.flat, row.bank]) {
      const cell = document.createElement("td");
      cell.textContent = money(value);
      tr.append(cell);
    }
    return tr;
  });
  byId("annual-rows").replaceChildren(...tableRows);
}

let currentRows;
function render() {
  const form = byId("assumptions");
  if (!form) return;
  const fields = Array.from(form.querySelectorAll('input[type="number"]'));
  const valid = fields.every((input) => input.validity.valid);
  byId("invalid-message").hidden = valid;
  byId("result-data").hidden = !valid;
  if (!valid) {
    currentRows = undefined;
    byId("difference").textContent = "—";
    byId("winner").textContent = "";
    byId("submitted-projection").value = "";
    drawRows([]);
    return;
  }

  const assumptions = Object.fromEntries(fields.map((input) => [input.name, input.valueAsNumber]));
  const { rows, upfront, payment } = project(assumptions);
  const final = rows.at(-1);
  const gap = Math.round(final.flat) - Math.round(final.bank);
  const winner = gap > 0 ? "in favour of buying to let" : gap < 0 ? "in favour of the bank" : "difference at whole-pound precision";
  const verdict = byId("verdict");
  verdict.dataset.leader = gap < 0 ? "bank" : gap > 0 ? "flat" : "tie";
  byId("difference").textContent = money(Math.abs(gap));
  byId("winner").textContent = winner;
  byId("flat-value").textContent = money(final.flat);
  byId("bank-value").textContent = money(final.bank);
  byId("upfront-value").textContent = money(upfront);
  byId("payment-value").textContent = money(payment);
  byId("cashflow-value").textContent = money(rows[0].cashflow);
  byId("submitted-projection").value =
    `Year 10 before tax: buy to let ${money(final.flat)}, keep in bank ${money(final.bank)}. Year 1 rental cash flow: ${money(rows[0].cashflow)}.`;

  currentRows = rows;
  drawChart(rows);
  drawRows(rows);
}

const formSelector = "#assumptions";
document.body.addEventListener("input", (event) => {
  if (event.target.matches(`${formSelector} input`)) render();
});
document.body.addEventListener("reset", (event) => {
  if (event.target.matches(formSelector)) requestAnimationFrame(render);
});
document.body.addEventListener("invalid", (event) => {
  if (!event.target.closest(formSelector)) return;
  const details = event.target.closest("details");
  if (details) details.open = true;
}, true);

const sizeObserver = new ResizeObserver(() => drawChart(currentRows));
const choiceObserver = new MutationObserver(updateSendNote);
function updateSendNote() {
  const sent = byId("flat-scenario")?.hasAttribute("data-lf-playground-chosen");
  const note = byId("send-note");
  if (note) note.textContent = sent
    ? "Scenario sent. If you change your figures, you can send the updated version."
    : "Send your figures when you’re ready for me to check what you might have missed.";
}
function connect() {
  if (!byId("plot")) return;
  sizeObserver.disconnect();
  sizeObserver.observe(byId("plot"));
  choiceObserver.disconnect();
  choiceObserver.observe(byId("flat-scenario"), {
    attributes: true, attributeFilter: ["data-lf-playground-chosen"],
  });
  updateSendNote();
  render();
}
document.addEventListener("lf-page-interface", connect);
connect();
