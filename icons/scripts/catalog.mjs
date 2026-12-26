import { badges, icons, variantBases, variants } from '../design/icons.mjs';
import { cutOut, parse, write } from './path.mjs';

/** Lower right corner reserved for a badge: a quadrant with a rounded inner corner. */
const corner = (x, y) => x > 62 && y > 62 && (x > 88 || y > 88 || Math.hypot(x - 88, y - 88) < 26);

/** Every icon as flat data: base designs first, then their state variants. */
export const catalog = Object.entries(icons).flatMap(([category, group]) => Object.entries(group).map(([name, paths]) => ({ name, category, d: write(parse(paths.join(''))) })));
for (const [category, group] of Object.entries(variants)) {
  for (const [base, states] of Object.entries(group)) {
    const paths = variantBases[base] ?? icons[category]?.[base];
    if (!paths) throw new Error(`Unknown base ${category}/${base}`);
    const cut = cutOut(paths.join(''), corner);
    for (const state of states) catalog.push({ name: `${base}-${state}`, category, base, state, d: cut + write(parse(badges[state].join(''))) });
  }
}
