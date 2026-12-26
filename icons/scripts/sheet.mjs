// Renders a contact sheet: node scripts/sheet.mjs <output.png> <start> <count> [columns] [variants]
import { writeFileSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';
import { catalog } from './catalog.mjs';

const [output, start = '0', count = '100', columns = '12', only] = process.argv.slice(2);
const list = catalog.filter((icon) => (only === 'variants' ? icon.base : only === 'all' || !icon.base)).slice(Number(start), Number(start) + Number(count));
const cell = 104;
const cols = Number(columns);
const width = cols * cell;
const height = Math.ceil(list.length / cols) * (cell + 14);
const body = list.map((icon, index) => {
  const x = (index % cols) * cell;
  const y = Math.floor(index / cols) * (cell + 14);
  return `<g transform="translate(${x + 14} ${y + 8}) scale(.6)"><path d="${icon.d}"/></g><text x="${x + cell / 2}" y="${y + cell + 1}" font-family="Arial" font-size="9.500" fill="#9a9a9a" text-anchor="middle" stroke="none">${icon.name}</text>`;
}).join('');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#141414"/><g fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>`;
writeFileSync(output, new Resvg(svg, { font: { loadSystemFonts: true } }).render().asPng());
