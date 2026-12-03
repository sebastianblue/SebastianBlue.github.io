"use strict";

const compatibilityMap = (() => {
  const heart = "M0 8C-3 5-10 1-10-4C-10-9-3-11 0-6C3-11 10-9 10-4C10 1 3 5 0 8Z";
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  let scene;

  function degreesFor(data) {
    const degrees = new Map(data.people.map((name) => [name, 0]));
    for (const { a, b } of data.pairs) {
      degrees.set(a, degrees.get(a) + 1);
      degrees.set(b, degrees.get(b) + 1);
    }
    return degrees;
  }

  function overview(nodes, pairs, frame) {
    const { width, height } = frame;
    const centerX = width / 2;
    const centerY = height / 2;
    const span = Math.min(width, height);
    const byName = new Map(nodes.map((node) => [node.name, node]));
    const links = pairs.map((pair) => ({
      from: byName.get(pair.a),
      to: byName.get(pair.b),
      distance: span * (.18 + .52 * (1 - pair.score / 100))
    }));
    let bestLoss = Infinity;
    let best;

    // Compare deterministic starting arrangements so dense groups spread out.
    const starts = nodes.length < 30 ? 3 : 1;
    for (let start = 0; start < starts; start++) {
      nodes.forEach((node, index) => {
        const angle = index * (start === 0 ? 2 * Math.PI / nodes.length : goldenAngle + .6 * (start - 1)) - Math.PI / 2;
        node.x = centerX + width * .32 * Math.cos(angle);
        node.y = centerY + height * .34 * Math.sin(angle);
      });
      for (let tick = 0; tick < 168; tick++) {
        for (const node of nodes) {
          node.dx = (centerX - node.x) * .012;
          node.dy = (centerY - node.y) * .019;
        }
        for (let i = 0; i < nodes.length; i++) {
          for (let j = i + 1; j < nodes.length; j++) {
            const a = nodes[i];
            const b = nodes[j];
            const dx = a.x - b.x || .01;
            const dy = a.y - b.y;
            const distance = Math.max(1, Math.hypot(dx, dy));
            const collision = Math.max(0, a.size + b.size + 11 - distance);
            const push = (Math.min(20, span ** 2 * .12 / distance ** 2) + .46 * collision) / distance;
            a.dx += dx * push;
            a.dy += dy * push;
            b.dx -= dx * push;
            b.dy -= dy * push;
          }
        }
        for (const { from, to, distance } of links) {
          const dx = to.x - from.x;
          const dy = to.y - from.y;
          const length = Math.max(1, Math.hypot(dx, dy));
          const pull = (length - distance) * .058 / length;
          from.dx += dx * pull;
          from.dy += dy * pull;
          to.dx -= dx * pull;
          to.dy -= dy * pull;
        }
        const step = .72 * (1 - tick / 220);
        for (const node of nodes) {
          const pad = node.size + 13;
          node.x = Math.max(pad, Math.min(width - pad, node.x + node.dx * step));
          node.y = Math.max(pad, Math.min(height - pad, node.y + node.dy * step));
        }
      }
      const loss = links.reduce((sum, { from, to, distance }) =>
        sum + (Math.hypot(from.x - to.x, from.y - to.y) - distance) ** 2, 0);
      if (loss < bestLoss) {
        bestLoss = loss;
        best = nodes.map(({ x, y }) => [x, y]);
      }
    }
    nodes.forEach((node, i) => { [node.x, node.y] = best[i]; });
  }

  function focus(nodes, frame) {
    const centerX = frame.width / 2;
    const centerY = frame.height / 2 - 3;
    const outer = Math.min(frame.width, frame.height) / 2 - 37;
    const inner = Math.min(68, outer * .57);
    const radiusFor = (score) => inner + (outer - inner) * (1 - score / 100);
    const [center, ...neighbors] = nodes;
    center.x = centerX;
    center.y = centerY;
    neighbors.forEach((node, index) => {
      node.distance = radiusFor(node.pair.score);
      node.angle = -.8 + index * goldenAngle;
    });

    // Move neighbors around their rings while keeping their score distances exact.
    for (let tick = 0; tick < 56; tick++) {
      for (let i = 0; i < neighbors.length; i++) {
        for (let j = i + 1; j < neighbors.length; j++) {
          const a = neighbors[i];
          const b = neighbors[j];
          const diff = a.angle - b.angle;
          const distance = Math.sqrt(Math.max(0, a.distance ** 2 + b.distance ** 2 - 2 * a.distance * b.distance * Math.cos(diff)));
          const overlap = a.size + b.size + 13 - distance;
          if (overlap <= 0) continue;
          const step = Math.sign(Math.sin(diff) || 1) * Math.min(.09, overlap / 170);
          a.angle += step;
          b.angle -= step;
        }
      }
    }
    for (const node of neighbors) {
      node.x = centerX + node.distance * Math.cos(node.angle);
      node.y = centerY + node.distance * Math.sin(node.angle);
    }
    return { x: centerX, y: centerY, rings: [25, 50, 75].map((score) => ({ score, radius: radiusFor(score) })) };
  }

  function placeLabels(nodes, frame) {
    const overlaps = (a, b) =>
      Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
      Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    const occupied = nodes.map(({ x, y, size }) => ({
      left: x - size, right: x + size, top: y - size, bottom: y + size
    }));
    for (const node of nodes.toSorted((a, b) => b.size - a.size)) {
      const width = Math.max(node.label.length, node.pair ? pairScore(node.pair).length : 0) * 7.2 + 8;
      const height = node.pair ? 31 : 17;
      const pad = node.size + 6;
      const { x, y } = node;
      const candidates = [
        { left: x - width / 2, top: y + pad },
        { left: x - width / 2, top: y - pad - height },
        { left: x + pad, top: y - height / 2 },
        { left: x - pad - width, top: y - height / 2 }
      ].map(({ left, top }) => ({
        left: Math.max(5, Math.min(frame.width - width - 5, left)),
        top: Math.max(4, Math.min(frame.height - height - 4, top))
      }));
      for (const box of candidates) {
        box.right = box.left + width;
        box.bottom = box.top + height;
        box.cost = occupied.reduce((sum, other) => sum + overlaps(box, other), 0);
      }
      const location = candidates.reduce((best, box) => box.cost < best.cost ? box : best);
      if (nodes.length > 24 && location.cost > 0) continue;
      node.labelPosition = { x: location.left + width / 2 - x, y: location.top + 13 - y };
      occupied.push(location);
    }
  }

  function build(data, names, pairs, person, frame, onSelect) {
    const svg = $("network");
    const drawing = svgElement("g");
    const degrees = degreesFor(data);
    const labelNames = shortNames(names);
    const maxDegree = Math.max(4, ...degrees.values());
    const largest = frame.width < 470 ? 19 : 25;
    const neighbors = new Map(person ? pairs.toSorted((a, b) => b.score - a.score).map((pair) =>
      [comparedWith(pair, person), pair]) : []);
    const ordered = person ? [person, ...neighbors.keys()] : names;
    const nodes = ordered.map((name) => ({
      name, degree: degrees.get(name), label: labelNames.get(name),
      size: largest * Math.sqrt(degrees.get(name) / maxDegree),
      pair: neighbors.get(name)
    }));

    if (person) {
      const guide = focus(nodes, frame);
      const rings = svgElement("g", { "aria-hidden": "true" });
      for (const { score, radius } of guide.rings) {
        rings.append(svgElement("circle", { cx: guide.x, cy: guide.y, r: radius, class: "score-ring" }));
        const label = svgElement("text", { x: guide.x + 6, y: guide.y - radius - 4, class: "ring-label" });
        label.textContent = score + "%";
        rings.append(label);
      }
      drawing.append(rings);
    } else {
      overview(nodes, pairs, frame);
    }
    placeLabels(nodes, frame);

    const positions = new Map(nodes.map((node) => [node.name, node]));
    const edges = pairs.toSorted((a, b) => a.score - b.score).map((pair) => {
      const a = positions.get(pair.a);
      const b = positions.get(pair.b);
      const edge = svgElement("line", {
        x1: a.x, y1: a.y, x2: b.x, y2: b.y,
        class: "edge band-" + band(pair.score),
        "stroke-width": .65 + pair.score * .025,
        "opacity": .32 + pair.score * .006
      });
      svgTitle(edge, pair.a + " and " + pair.b + " · " + pairScore(pair));
      drawing.append(edge);
      return { edge, pair };
    });

    const vertices = svgElement("g");
    for (const node of nodes) {
      const { name, size, degree, pair, labelPosition } = node;
      const details = name + " · " + degree + (degree === 1 ? " reported pair" : " reported pairs");
      const description = pair ? details + " · " + pairScore(pair) + " with " + person : details;
      const group = svgElement("g", {
        class: "person" + (name === person ? " center-person" : pair ? " band-" + band(pair.score) : ""),
        role: "button",
        tabindex: 0,
        "aria-pressed": String(name === person),
        "aria-label": description,
        transform: "translate(" + node.x + " " + node.y + ")"
      });
      svgTitle(group, description);
      group.append(
        svgElement("circle", { class: "node-target", r: Math.max(17, size + 3) }),
        svgElement("path", { class: "node", d: heart, transform: "scale(" + size / 10 + ")", "vector-effect": "non-scaling-stroke" })
      );
      if (labelPosition) {
        const label = svgElement("text", { ...labelPosition, class: "node-label" });
        label.textContent = node.label;
        group.append(label);
        if (pair) {
          const score = svgElement("text", { x: labelPosition.x, y: labelPosition.y + 14, class: "node-score" });
          score.textContent = pairScore(pair);
          group.append(score);
        }
      }
      group.addEventListener("click", () => onSelect(name));
      group.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(name);
        }
      });
      node.group = group;
      vertices.append(group);
    }
    drawing.append(vertices);
    svg.setAttribute("viewBox", "0 0 " + frame.width + " " + frame.height);
    svg.setAttribute("aria-label", person ? "Score distances from " + person : "Network of reported compatibility scores");
    const focused = scene?.nodes.find((node) => node.group === document.activeElement)?.name;
    svg.replaceChildren(drawing);
    if (focused) nodes.find((node) => node.name === focused)?.group.focus({ preventScroll: true });
    return { nodes, edges };
  }

  function render(data, shown, person, minimum, onSelect) {
    const chart = $("network-view");
    const svg = $("network");
    const message = $("graph-message");
    const frame = { width: chart.clientWidth, height: chart.clientHeight };
    if (!frame.width || !frame.height) return;

    const active = new Set(shown.flatMap(({ a, b }) => [a, b]));
    const pairs = person ? data.pairs.filter(({ a, b }) => a === person || b === person) : data.pairs;
    let names = person ? [person, ...pairs.map((pair) => comparedWith(pair, person))] : data.people;
    const isDense = names.length > plotLimit;
    if (isDense) names = person ? [person, ...[...active].filter((name) => name !== person)] : [...active];
    const limited = names.length > plotLimit;
    svg.toggleAttribute("hidden", limited);
    message.hidden = !limited && Boolean(shown.length);
    message.textContent = limited ? "Pick a person or raise the minimum score to narrow the map." : "No reported pairs in this range.";
    if (limited || !names.length) {
      svg.replaceChildren();
      scene = null;
      return;
    }

    const densityFilter = isDense ? minimum : null;
    if (scene?.data !== data || scene.person !== person || scene.width !== frame.width || scene.height !== frame.height || scene.densityFilter !== densityFilter) {
      scene = {
        data, person, ...frame, densityFilter,
        ...build(data, names, isDense ? shown : pairs, person, frame, onSelect)
      };
    }
    for (const { edge, pair } of scene.edges) edge.classList.toggle("filtered", pair.score < minimum);
    for (const { group, name, pair } of scene.nodes) {
      const hidden = Boolean(pair && pair.score < minimum);
      group.classList.toggle("filtered", hidden);
      group.classList.toggle("quiet", !person && !active.has(name));
      group.setAttribute("tabindex", hidden ? "-1" : "0");
    }
  }

  return { render };
})();
