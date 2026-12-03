"use strict";

const $ = (id) => document.getElementById(id);
const svgNS = "http://www.w3.org/2000/svg";
const graphWidth = 760;
const graphHeight = 400;
const plotLimit = 72;
const bins = ["0–<20", "20–<40", "40–<60", "60–<80", "80–100"];
const names = ["Avery", "Blair", "Casey", "Devin", "Ellis", "Finley", "Jules", "Morgan", "Riley", "Sage", "Tatum", "Val"];
const demo = {
  title: "Explore who compared scores and how the numbers shake out.",
  method: "The demo uses fictional scores. Load a results JSON file to explore your own data. Files are read on this device and cleared when you reload.",
  pairs: [
    [0, 1, 64.2], [0, 4, 39.7], [0, 6, 94.3], [0, 9, 76.2], [0, 10, 28.5],
    [1, 2, 82.6], [1, 4, 41.3], [1, 7, 48.8], [1, 11, 71.2], [2, 4, 55.1],
    [2, 7, 61.4], [2, 8, 72.7], [2, 11, 15.7], [3, 4, 88.1], [3, 5, 72.2],
    [3, 6, 53.8], [3, 7, 66.9], [3, 10, 37.0], [4, 7, 9.6], [4, 8, 60.6],
    [4, 9, 83.2], [5, 8, 59.8], [5, 10, 69.6], [6, 8, 83.9], [6, 9, 28.9],
    [6, 10, 74.4], [7, 11, 48.1], [8, 10, 64.9], [8, 11, 32.1], [9, 11, 92.3]
  ].map(([a, b, score]) => ({ a: names[a], b: names[b], score, source: "Fictional demo" }))
};

const state = { data: null, person: "", minimum: 0, sort: "high", view: "network" };
let graph = { edges: [], nodes: [] };
let importID = 0;
const integer = new Intl.NumberFormat("en");
const decimal = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
const medianFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const scoreText = (value) => decimal.format(value) + "%";
const pairScore = (pair) => (pair.approximate ? "~" : "") + scoreText(pair.score);
const band = (score) => Math.min(4, Math.floor(score / 20));
const pairKey = (a, b) => JSON.stringify([a, b].sort());
const comparedWith = (pair, person) => pair.a === person ? pair.b : pair.a;

function recordText(value, limit = 120) {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

function validScore(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
}

function normalize(data, filename) {
  if (!data || !Array.isArray(data.pairs) || !data.pairs.length) {
    throw new Error("Choose a JSON file with a nonempty pairs array.");
  }

  const people = new Map();
  const labelFor = (name) => {
    const label = recordText(name);
    if (!label) return "";
    const key = label.toLocaleLowerCase("en");
    if (!people.has(key)) people.set(key, label);
    return people.get(key);
  };
  const uniquePairs = new Map();

  data.pairs.forEach((row, index) => {
    const a = labelFor(row?.a);
    const b = labelFor(row?.b);
    const score = row?.score;
    if (!a || !b || a === b || !validScore(score)) {
      throw new Error("Pair " + (index + 1) + " needs two different names and a score from 0 to 100.");
    }
    const key = pairKey(a, b);
    const source = recordText(row.source, 240);
    const approximate = row.approximate === true;
    const prior = uniquePairs.get(key);
    if (!prior) {
      uniquePairs.set(key, { a, b, score, approximate, sources: new Set(source ? [source] : []) });
      return;
    }

    if (prior.score !== score) {
      const approxScore = prior.approximate ? prior.score : score;
      const exactScore = prior.approximate ? score : prior.score;
      if (prior.approximate === approximate || Math.floor(exactScore) !== approxScore) {
        throw new Error("Two different scores were provided for " + a + " and " + b + ".");
      }
      prior.score = exactScore;
    }
    prior.approximate = prior.approximate && approximate;
    if (source) prior.sources.add(source);
  });

  const pairPeople = [...people.values()].sort((a, b) => a.localeCompare(b));
  const matches = (Array.isArray(data.officialMatches) ? data.officialMatches : []).map((row, index) => {
    const person = labelFor(row?.person);
    if (!person || !validScore(row?.score)) {
      throw new Error("Official match " + (index + 1) + " needs a name and a score from 0 to 100.");
    }
    return { person, partner: labelFor(row.partner), score: row.score, source: recordText(row.source, 240) };
  });

  return {
    title: recordText(data.title, 160) || filename.replace(/\.json$/i, ""),
    method: recordText(data.method, 1600),
    pairs: [...uniquePairs.values()],
    people: pairPeople,
    matches
  };
}

function element(tag, text = "", className = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  if (className) el.className = className;
  return el;
}

function svgElement(tag, attributes = {}) {
  const el = document.createElementNS(svgNS, tag);
  for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
  return el;
}

function svgTitle(node, text) {
  const title = svgElement("title");
  title.textContent = text;
  node.append(title);
}

function layout(people, pairs) {
  const nodes = new Map(people.map((name, index) => {
    const angle = index * 2 * Math.PI / people.length - Math.PI / 2;
    return [name, {
      x: graphWidth / 2 + 210 * Math.cos(angle),
      y: graphHeight / 2 + 135 * Math.sin(angle),
      dx: 0, dy: 0, degree: 0
    }];
  }));
  const points = [...nodes.values()];
  const edges = pairs.map(({ a, b }) => {
    const from = nodes.get(a);
    const to = nodes.get(b);
    from.degree++;
    to.degree++;
    return [from, to];
  });
  const linkLength = Math.max(70, Math.min(170, 190 - people.length * 2.3));

  for (let tick = 0; tick < 205; tick++) {
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      a.dx = (graphWidth / 2 - a.x) * .023;
      a.dy = (graphHeight / 2 - a.y) * .034;
    }
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      for (let j = i + 1; j < points.length; j++) {
        const b = points[j];
        const dx = a.x - b.x || .01;
        const dy = a.y - b.y;
        const distance = Math.max(3, Math.hypot(dx, dy));
        const force = Math.min(20, 145000 / (distance * distance));
        const fx = dx * force / distance;
        const fy = dy * force / distance;
        a.dx += fx;
        a.dy += fy;
        b.dx -= fx;
        b.dy -= fy;
      }
    }
    for (const [a, b] of edges) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const distance = Math.max(1, Math.hypot(dx, dy));
      const strength = (distance - linkLength) * .052 / distance;
      a.dx += dx * strength;
      a.dy += dy * strength;
      b.dx -= dx * strength;
      b.dy -= dy * strength;
    }
    const step = .62 * (1 - tick / 230);
    for (const node of points) {
      node.x = Math.max(65, Math.min(graphWidth - 65, node.x + node.dx * step));
      node.y = Math.max(28, Math.min(graphHeight - 43, node.y + node.dy * step));
    }
  }
  return nodes;
}

function shortNames(people) {
  const firsts = people.map((name) => name.split(/\s+/)[0]);
  const counts = new Map();
  for (const name of firsts) counts.set(name, (counts.get(name) || 0) + 1);
  return new Map(people.map((name, index) => {
    const first = firsts[index];
    const compact = counts.get(first) > 1 ? name : first;
    return [name, compact.length > 18 ? compact.slice(0, 17) + "…" : compact];
  }));
}

function buildNetwork(data) {
  const svg = $("network");
  const message = $("graph-message");
  svg.replaceChildren();
  svg.setAttribute("viewBox", "0 0 " + graphWidth + " " + graphHeight);
  graph = { edges: [], nodes: [] };
  if (data.people.length > plotLimit) {
    svg.hidden = true;
    message.hidden = false;
    message.textContent = "This network supports up to " + plotLimit + " people. Filter the score table or pair grid to explore this file.";
    return;
  }
  svg.hidden = false;
  message.hidden = true;

  const positions = layout(data.people, data.pairs);
  const labels = shortNames(data.people);
  const links = svgElement("g");
  const vertices = svgElement("g");

  for (const pair of data.pairs.toSorted((a, b) => a.score - b.score)) {
    const a = positions.get(pair.a);
    const b = positions.get(pair.b);
    const edge = svgElement("line", {
      x1: a.x, y1: a.y, x2: b.x, y2: b.y,
      class: "edge band-" + band(pair.score),
      "stroke-width": 1.15 + pair.score * .023
    });
    svgTitle(edge, pair.a + " and " + pair.b + " · " + pairScore(pair));
    links.append(edge);
    graph.edges.push({ edge, pair });
  }

  for (const [name, node] of positions) {
    const radius = 6 + Math.min(7, Math.sqrt(node.degree) * 1.95);
    const group = svgElement("g", {
      class: "person", role: "button", tabindex: 0, "aria-pressed": "false",
      "aria-label": name + ", " + node.degree + (node.degree === 1 ? " reported pair" : " reported pairs"),
      transform: "translate(" + node.x + " " + node.y + ")"
    });
    const label = svgElement("text", { class: "node-label", y: radius + 15 });
    label.textContent = labels.get(name);
    svgTitle(group, name);
    group.append(
      svgElement("circle", { class: "node-halo", r: radius + 4.2 }),
      svgElement("path", {
        class: "node",
        d: "M0 9 -9 .6C-16-6.5-7.8-14 .0-7 7.8-14 16-6.5 9 .6Z",
        transform: "scale(" + (radius / 12) + ")"
      }),
      label
    );
    const select = () => setPerson(state.person === name ? "" : name);
    group.addEventListener("click", select);
    group.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        select();
      }
    });
    vertices.append(group);
    graph.nodes.push({ group, name });
  }
  svg.append(links, vertices);
}

function updateNetwork(active) {
  for (const { edge, pair } of graph.edges) {
    const visible = active.has(pair.a) && active.has(pair.b) && pair.score >= state.minimum &&
      (!state.person || pair.a === state.person || pair.b === state.person);
    edge.classList.toggle("inactive", !visible);
    edge.classList.toggle("selected", visible && Boolean(state.person));
  }
  for (const { group, name } of graph.nodes) {
    group.classList.toggle("inactive", !active.has(name) && state.person !== name);
    group.setAttribute("aria-pressed", String(state.person === name));
  }
}

function showMatrix(pairs, active) {
  const view = $("matrix-view");
  const people = [...active].sort((a, b) => a.localeCompare(b));
  if (!people.length || people.length > plotLimit) {
    view.replaceChildren(element("p", !people.length ? "No pairs match these filters." : "Filter to " + plotLimit + " people or fewer to view the pair grid.", "empty"));
    return;
  }
  const cells = new Map(pairs.map((pair) => [pairKey(pair.a, pair.b), pair]));
  const labels = shortNames(people);
  const table = element("table", "", "matrix");
  table.setAttribute("aria-label", "Pair grid of reported scores");
  const header = table.createTHead().insertRow();
  const corner = element("th", "Person");
  corner.scope = "col";
  header.append(corner);
  for (const name of people) {
    const th = element("th", labels.get(name));
    th.scope = "col";
    th.title = name;
    header.append(th);
  }
  const body = table.createTBody();
  for (const rowName of people) {
    const row = body.insertRow();
    const heading = element("th", labels.get(rowName));
    heading.scope = "row";
    heading.title = rowName;
    row.append(heading);
    for (const colName of people) {
      const cell = row.insertCell();
      const pair = cells.get(pairKey(rowName, colName));
      cell.textContent = pair ? pairScore(pair) : "–";
      if (pair) {
        cell.dataset.score = String(pair.score);
        cell.className = "band-" + band(pair.score);
        cell.title = rowName + " and " + colName + " · " + pairScore(pair);
      } else if (rowName === colName) {
        cell.className = "self";
      }
    }
  }
  view.replaceChildren(table);
}

function showHistogram(pairs) {
  const counts = bins.map(() => 0);
  for (const pair of pairs) counts[band(pair.score)]++;
  const max = Math.max(1, ...counts);
  const bars = element("ol", "", "hist-bars");
  bars.setAttribute("aria-label", "Number of reported scores by percent range");
  bins.forEach((label, i) => {
    const li = element("li", "", "hist-bin");
    li.setAttribute("aria-label", label + " percent, " + counts[i] + " pairs");
    const track = element("div", "", "bar-track");
    const bar = element("span", "", "bar band-" + i);
    bar.style.setProperty("--height", 91 * counts[i] / max + "%");
    bar.append(element("span", String(counts[i]), "bar-count"));
    track.append(bar);
    li.append(track, element("span", label, "bin-label"));
    bars.append(li);
  });
  $("histogram").replaceChildren(bars);
}

function showTable(pairs) {
  const rows = document.createDocumentFragment();
  const byName = (a, b) => a.a.localeCompare(b.a) || a.b.localeCompare(b.b);
  const sorted = pairs.toSorted((a, b) => {
    if (state.sort === "name") return byName(a, b);
    return (state.sort === "high" ? b.score - a.score : a.score - b.score) || byName(a, b);
  });
  for (const pair of sorted) {
    const row = element("tr");
    const score = element("td");
    score.append(element("span", pairScore(pair), "score-tag band-" + band(pair.score)));
    const first = state.person || pair.a;
    row.append(element("td", first), element("td", comparedWith(pair, first)), score, element("td", [...pair.sources].join(" · ") || "–"));
    rows.append(row);
  }
  if (!sorted.length) {
    const row = element("tr");
    const cell = element("td", "No pairs match these filters.", "empty");
    cell.colSpan = 4;
    row.append(cell);
    rows.append(row);
  }
  $("score-rows").replaceChildren(rows);
}

function showMatches(matches) {
  $("official-matches").hidden = !matches.length;
  $("match-rows").replaceChildren(...matches.map((match) => {
    const row = element("li");
    row.append(element("strong", match.person), element("span", scoreText(match.score), "score-tag band-" + band(match.score)));
    row.append(element("span", [match.partner || "Partner unreported", match.source].filter(Boolean).join(" · ")));
    return row;
  }));
}

function render() {
  const data = state.data;
  const pairs = data.pairs.filter((pair) => pair.score >= state.minimum &&
    (!state.person || pair.a === state.person || pair.b === state.person));
  const active = new Set(pairs.flatMap((pair) => [pair.a, pair.b]));
  const ranked = pairs.toSorted((a, b) => a.score - b.score);
  const highest = ranked.at(-1);
  const middle = Math.floor(ranked.length / 2);
  const median = ranked.length ? (ranked[middle].score + ranked[Math.ceil(ranked.length / 2) - 1].score) / 2 : null;
  const filtered = pairs.length !== data.pairs.length;
  const tied = highest ? ranked.filter((pair) => pair.score === highest.score) : [];
  const approximate = pairs.filter((pair) => pair.approximate).length;

  $("pair-count").textContent = integer.format(pairs.length);
  $("pair-note").textContent = filtered ? "of " + integer.format(data.pairs.length) + " in the file" : "Unique comparisons";
  $("person-count").textContent = integer.format(active.size);
  $("person-note").textContent = filtered ? "of " + integer.format(data.people.length) + " in the file" : "With a reported score";
  $("median-score").textContent = median === null ? "–" : medianFormat.format(median) + "%";
  $("median-note").textContent = approximate ? approximate + (approximate === 1 ? " approximate score" : " approximate scores") + " included" : "Across visible pairs";
  $("top-score").textContent = highest ? pairScore(highest) : "–";
  $("top-note").textContent = tied.length > 1 ? tied.length + " pairs tied" : highest ? highest.a + " & " + highest.b : "No scores in view";

  $("score-threshold").textContent = state.minimum + "%";
  $("clear-filters").disabled = !state.person && state.minimum === 0;
  $("row-count").textContent = integer.format(pairs.length) + (pairs.length === 1 ? " comparison" : " comparisons") + " shown";
  $("network-summary").textContent = state.person
    ? pairs.length + (pairs.length === 1 ? " reported pair with " : " reported pairs with ") + state.person
    : "Each line represents one reported comparison.";
  $("network-hint").textContent = state.view === "matrix"
    ? "Scroll across to compare more people."
    : "Select a name to focus on their pairs.";
  $("network-view").hidden = state.view !== "network";
  $("matrix-view").hidden = state.view !== "matrix";
  $("show-network").setAttribute("aria-pressed", String(state.view === "network"));
  $("show-matrix").setAttribute("aria-pressed", String(state.view === "matrix"));

  updateNetwork(active);
  if (state.view === "matrix") showMatrix(pairs, active);
  showHistogram(pairs);
  showTable(pairs);
}

function setPerson(name) {
  state.person = name;
  $("person-filter").value = name;
  render();
}

function setData(data, mode, preserve = false) {
  state.data = data;
  if (!preserve) state.minimum = 0;
  if (!preserve || !data.people.includes(state.person)) state.person = "";
  $("score-filter").value = String(state.minimum);
  $("data-badge").textContent = mode === "room" ? "Simps room" : mode === "file" ? "Local file" : "Demo data";
  $("data-badge").dataset.local = String(mode !== "demo");
  $("dataset-intro").textContent = data.title;
  $("method-note").textContent = data.method || "Every line represents one distinct pair from the imported file. Figures reflect reported scores.";
  const select = $("person-filter");
  select.replaceChildren(new Option("Everyone", ""), ...data.people.map((name) => new Option(name, name)));
  select.value = state.person;
  const possible = data.people.length * (data.people.length - 1) / 2;
  const coverage = data.pairs.length / possible;
  $("coverage-number").textContent = Math.round(100 * coverage) + "%";
  $("coverage-progress").value = coverage;
  $("coverage-note").textContent = integer.format(data.pairs.length) + " of " + integer.format(possible) + " possible pairs among " + integer.format(data.people.length) + " people in the file.";
  buildNetwork(data);
  showMatches(data.matches);
  render();
}

$("open-file").addEventListener("click", () => $("data-file").click());
$("data-file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;

  const thisImport = ++importID;
  const status = $("import-status");
  try {
    if (file.size > 2_000_000) throw new Error("Choose a data file smaller than 2 MB.");
    const contents = await file.text();
    if (thisImport !== importID) return;
    let parsed;
    try {
      parsed = JSON.parse(contents.replace(/^\uFEFF/, ""));
    } catch {
      throw new Error("This file couldn’t be read as JSON.");
    }
    const data = normalize(parsed, file.name);
    document.dispatchEvent(new Event("pact:open-file"));
    setData(data, "file");
    status.textContent = file.name + " is open. Your results are in this browser tab.";
    status.dataset.error = "false";
  } catch (error) {
    if (thisImport !== importID) return;
    status.textContent = error.message;
    status.dataset.error = "true";
  }
});
$("person-filter").addEventListener("change", (event) => setPerson(event.target.value));
$("score-filter").addEventListener("input", (event) => {
  state.minimum = Number(event.target.value);
  render();
});
$("clear-filters").addEventListener("click", () => {
  state.minimum = 0;
  $("score-filter").value = "0";
  setPerson("");
});
$("sort-order").addEventListener("change", (event) => {
  state.sort = event.target.value;
  render();
});
$("show-network").addEventListener("click", () => {
  state.view = "network";
  render();
});
$("show-matrix").addEventListener("click", () => {
  state.view = "matrix";
  render();
});

setData(normalize(demo, "demo.json"), "demo");
