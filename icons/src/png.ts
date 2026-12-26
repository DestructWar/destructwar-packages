import { resolveStyle, toSvg, type Icon, type IconStyle } from './icon.js';

/** Renders a transparent PNG at any size and color. Needs the optional package `@resvg/resvg-js`. */
export async function toPng(icon: Icon, style: IconStyle = {}): Promise<Buffer> {
  const { size, color } = resolveStyle(style);
  if (color.toLowerCase() === 'currentcolor') throw new TypeError('A PNG needs a real color, not currentColor.');
  let Resvg: typeof import('@resvg/resvg-js').Resvg;
  try { ({ Resvg } = await import('@resvg/resvg-js')); } catch (error) {
    throw new Error('Install @resvg/resvg-js to create PNG files, or use the ready 128x128 files in assets/png.', { cause: error });
  }
  return new Resvg(toSvg(icon, style), { fitTo: { mode: 'width', value: Math.round(size) }, font: { loadSystemFonts: false } }).render().asPng();
}
