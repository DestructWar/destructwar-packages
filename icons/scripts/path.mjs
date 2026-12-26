// Exact clipping of stroke paths, so cut ends keep their round caps instead of being masked flat.
const ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, A: 7, Z: 0 };

/** Splits path data into subpaths made only of lines and cubic curves with absolute points. */
export function parse(d) {
  const tokens = d.match(/[a-z]|-?(?:\d+\.?\d*|\.\d+)/gi);
  const subpaths = [];
  let [x, y, sx, sy, command, i] = [0, 0, 0, 0, '', 0];
  let segments;
  while (i < tokens.length) {
    if (/[a-z]/i.test(tokens[i])) command = tokens[i++];
    const type = command.toUpperCase();
    if (!(type in ARGS)) throw new Error(`Unsupported path command ${command}`);
    const relative = command !== type;
    const v = tokens.slice(i, i + ARGS[type]).map(Number);
    if (v.length !== ARGS[type] || v.some(Number.isNaN)) throw new Error(`Bad arguments for ${command} in ${d}`);
    i += ARGS[type];
    const [ox, oy] = relative ? [x, y] : [0, 0];
    if (type === 'M') {
      [x, y] = [v[0] + ox, v[1] + oy];
      [sx, sy] = [x, y];
      segments = [];
      subpaths.push({ segments, closed: false });
      command = relative ? 'l' : 'L';
      continue;
    }
    // Drawing after Z continues from the start point as a new subpath.
    if (!segments) { segments = []; subpaths.push({ segments, closed: false }); }
    const line = (nx, ny) => { segments.push([[x, y], [nx, ny]]); [x, y] = [nx, ny]; };
    if (type === 'L') line(v[0] + ox, v[1] + oy);
    if (type === 'H') line(v[0] + ox, y);
    if (type === 'V') line(x, v[0] + oy);
    if (type === 'C') {
      segments.push([[x, y], [v[0] + ox, v[1] + oy], [v[2] + ox, v[3] + oy], [v[4] + ox, v[5] + oy]]);
      [x, y] = [v[4] + ox, v[5] + oy];
    }
    if (type === 'S') {
      // The first control point mirrors the last one of the curve before it.
      const last = segments.at(-1);
      const mirrored = last?.length === 4 ? [2 * x - last[2][0], 2 * y - last[2][1]] : [x, y];
      segments.push([[x, y], mirrored, [v[0] + ox, v[1] + oy], [v[2] + ox, v[3] + oy]]);
      [x, y] = [v[2] + ox, v[3] + oy];
    }
    if (type === 'A') {
      const end = [v[5] + ox, v[6] + oy];
      segments.push(...arcToCubics([x, y], end, v[0], v[1], v[2], v[3], v[4]));
      [x, y] = end;
    }
    if (type === 'Z') {
      if (Math.hypot(x - sx, y - sy) > 0.05) line(sx, sy);
      subpaths.at(-1).closed = true;
      [x, y] = [sx, sy];
      segments = undefined;
    }
  }
  return subpaths;
}

function arcToCubics([x1, y1], [x2, y2], rx, ry, rotation, large, sweep) {
  if (rotation) throw new Error('Rotated arcs are not used in this set.');
  const [dx, dy] = [(x1 - x2) / 2, (y1 - y2) / 2];
  const scale = Math.max(1, Math.sqrt((dx / rx) ** 2 + (dy / ry) ** 2));
  [rx, ry] = [rx * scale, ry * scale];
  const top = Math.max(0, rx ** 2 * ry ** 2 - rx ** 2 * dy ** 2 - ry ** 2 * dx ** 2);
  const k = (large === sweep ? -1 : 1) * Math.sqrt(top / (rx ** 2 * dy ** 2 + ry ** 2 * dx ** 2));
  const [ux, uy] = [(k * rx * dy) / ry, (-k * ry * dx) / rx];
  const [cx, cy] = [ux + (x1 + x2) / 2, uy + (y1 + y2) / 2];
  const from = Math.atan2((dy - uy) / ry, (dx - ux) / rx);
  let delta = Math.atan2((-dy - uy) / ry, (-dx - ux) / rx) - from;
  if (sweep && delta < 0) delta += 2 * Math.PI;
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  const count = Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-6);
  const step = delta / count;
  const h = (4 / 3) * Math.tan(step / 4);
  return Array.from({ length: count }, (_, i) => {
    const [a, b] = [from + i * step, from + (i + 1) * step];
    const p = (cos, sin) => [cx + rx * cos, cy + ry * sin];
    return [p(Math.cos(a), Math.sin(a)), p(Math.cos(a) - h * Math.sin(a), Math.sin(a) + h * Math.cos(a)), p(Math.cos(b) + h * Math.sin(b), Math.sin(b) - h * Math.cos(b)), p(Math.cos(b), Math.sin(b))];
  });
}

const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
function split(points, t) {
  const left = [points[0]];
  const right = [points.at(-1)];
  let row = points;
  while (row.length > 1) {
    row = row.slice(1).map((p, i) => mix(row[i], p, t));
    left.push(row[0]);
    right.unshift(row.at(-1));
  }
  return [left, right];
}
const pointAt = (points, t) => split(points, t)[0].at(-1);
const slice = (points, a, b) => { const tail = a > 0 ? split(points, a)[1] : points; return b < 1 ? split(tail, (b - a) / (1 - a))[0] : tail; };
export const lengthOf = (points) => { let sum = 0; let last = points[0]; for (let i = 1; i <= 24; i++) { const p = pointAt(points, i / 24); sum += Math.hypot(p[0] - last[0], p[1] - last[1]); last = p; } return sum; };

/** Removes the parts of a path inside a region. Leftovers shorter than `minimum` are dropped. */
export function cutOut(d, inside, minimum = 12) {
  const kept = [];
  for (const { segments, closed } of parse(d)) {
    const runs = [];
    let touched = false;
    let open = false;
    for (const points of segments) {
      const steps = 96;
      const states = Array.from({ length: steps + 1 }, (_, i) => inside(...pointAt(points, i / steps)));
      const cuts = [0];
      for (let i = 0; i < steps; i++) {
        if (states[i] === states[i + 1]) continue;
        let [low, high] = [i / steps, (i + 1) / steps];
        for (let n = 0; n < 24; n++) { const middle = (low + high) / 2; if (inside(...pointAt(points, middle)) === states[i]) low = middle; else high = middle; }
        cuts.push(low);
      }
      cuts.push(1);
      for (let i = 1; i < cuts.length; i++) {
        if (cuts[i] - cuts[i - 1] < 1e-6) continue;
        if (inside(...pointAt(points, (cuts[i - 1] + cuts[i]) / 2))) { touched = true; open = false; continue; }
        if (!open) runs.push([]);
        runs.at(-1).push(slice(points, cuts[i - 1], cuts[i]));
        open = true;
      }
    }
    if (!touched) { kept.push({ segments, closed }); continue; }
    // In a closed shape the last run continues into the first one.
    if (closed && runs.length > 1 && open && !inside(...segments[0][0])) runs[0].unshift(...runs.pop());
    for (const run of runs) if (run.reduce((sum, points) => sum + lengthOf(points), 0) >= minimum) kept.push({ segments: run, closed: false });
  }
  return write(kept);
}

export function write(subpaths) {
  const n = (value) => String(Math.round(value * 10) / 10).replace(/^(-?)0\./, '$1.');
  return subpaths.map(({ segments, closed }) => {
    const parts = segments.map((points) => {
      const [[x, y], end] = [points[0], points.at(-1)];
      if (points.length === 4) return `C${points.slice(1).flat().map(n).join(' ')}`;
      if (Math.abs(end[0] - x) < 0.02 && Math.abs(end[1] - y) < 0.02) return 'h.01';
      return n(end[1]) === n(y) ? `H${n(end[0])}` : n(end[0]) === n(x) ? `V${n(end[1])}` : `L${n(end[0])} ${n(end[1])}`;
    });
    return `M${segments[0][0].map(n).join(' ')}${parts.join('')}${closed ? 'Z' : ''}`;
  }).join('').replace(/ -/g, '-');
}
