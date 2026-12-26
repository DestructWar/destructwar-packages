// Drawing helpers for a 128 x 128 canvas. Everything is a stroke; artwork stays between 12 and 116.
const n = (value) => String(Math.round(value * 100) / 100);
export const C = (cx, cy, r) => `M${n(cx - r)} ${n(cy)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0Z`;
export const E = (cx, cy, rx, ry) => `M${n(cx - rx)} ${n(cy)}a${n(rx)} ${n(ry)} 0 1 0 ${n(2 * rx)} 0a${n(rx)} ${n(ry)} 0 1 0 ${n(-2 * rx)} 0Z`;
export const R = (x, y, w, h, r = 12) => `M${n(x + r)} ${n(y)}H${n(x + w - r)}a${n(r)} ${n(r)} 0 0 1 ${n(r)} ${n(r)}V${n(y + h - r)}a${n(r)} ${n(r)} 0 0 1 ${n(-r)} ${n(r)}H${n(x + r)}a${n(r)} ${n(r)} 0 0 1 ${n(-r)} ${n(-r)}V${n(y + r)}a${n(r)} ${n(r)} 0 0 1 ${n(r)} ${n(-r)}Z`;
export const L = (...p) => `M${n(p[0])} ${n(p[1])}L${p.slice(2).map(n).join(' ')}`;
export const D = (...p) => { let d = ''; for (let i = 0; i < p.length; i += 2) d += `M${n(p[i])} ${n(p[i + 1])}h.01`; return d; };
export const at = (cx, cy, r, deg) => [cx + r * Math.cos((deg * Math.PI) / 180), cy + r * Math.sin((deg * Math.PI) / 180)];
/** Closed polygon from polar points, for stars, gears and similar. */
export const polar = (cx, cy, radii, start = -90) => `M${radii.map((r, i) => at(cx, cy, r, start + (i * 360) / radii.length).map(n).join(' ')).join('L')}Z`;
export const rays = (cx, cy, inner, outer, count, start = -90) => Array.from({ length: count }, (_, i) => L(...at(cx, cy, inner, start + (i * 360) / count), ...at(cx, cy, outer, start + (i * 360) / count))).join('');
export const arc = (cx, cy, r, from, to) => { const [a, b] = [at(cx, cy, r, from), at(cx, cy, r, to)]; return `M${a.map(n).join(' ')}A${n(r)} ${n(r)} 0 ${Math.abs(to - from) > 180 ? 1 : 0} ${to > from ? 1 : 0} ${b.map(n).join(' ')}`; };
export const gear = (cx, cy, r, teeth = 8) => polar(cx, cy, Array.from({ length: teeth * 4 }, (_, i) => (i % 4 < 2 ? r : r * 0.76)), -90 - 360 / (teeth * 8));
