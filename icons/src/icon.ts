/** Icon artwork on a 128 x 128 canvas, drawn as strokes with round caps and joins. */
export interface Icon {
  readonly name: string;
  readonly category: string;
  /** SVG path data. */
  readonly d: string;
}

export interface IconStyle {
  /** Width and height in pixels. Defaults to 128. */
  size?: number;
  /** Hex, rgb()/rgba(), a color name or `currentColor`. Defaults to #FFFFFF. */
  color?: string;
  /** Stroke width on the 128 unit canvas, from 1 to 16. Defaults to 8. */
  strokeWidth?: number;
  /** Optional soft glow, from 0 to 10. Off by default. */
  glow?: number;
  /** Accessible name. Without it the icon is hidden from screen readers. */
  title?: string;
}

const COLOR = /^(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|[a-z]{3,24}|rgba?\([\d.,%/\s]{5,40}\))$/i;

export interface ResolvedStyle { size: number; color: string; strokeWidth: number; glow: number }

/** Applies defaults and rejects values that are out of range or could break out of an attribute. */
export function resolveStyle({ size = 128, color = '#FFFFFF', strokeWidth = 8, glow = 0 }: IconStyle = {}): ResolvedStyle {
  const inRange = (name: string, value: number, min: number, max: number) => {
    if (typeof value !== 'number' || !(value >= min && value <= max)) throw new RangeError(`${name} must be a number from ${min} to ${max}.`);
  };
  inRange('size', size, 1, 4096);
  inRange('strokeWidth', strokeWidth, 1, 16);
  inRange('glow', glow, 0, 10);
  if (typeof color !== 'string' || !COLOR.test(color)) throw new TypeError('color is not a supported color value.');
  return { size, color, strokeWidth, glow };
}

function assertIcon(icon: Icon): void {
  if (!/^[\dA-Za-z .,-]+$/.test(icon.d)) throw new TypeError('The icon contains invalid path data.');
}

/** Renders an icon as SVG text. All input is validated, so the result is safe to place in HTML. */
export function toSvg(icon: Icon, style: IconStyle = {}): string {
  assertIcon(icon);
  const { size, color, strokeWidth, glow } = resolveStyle(style);
  const title = style.title?.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
  // The id depends only on the amount, so two icons with the same id share an identical filter.
  const id = `dw-glow-${String(glow).replace('.', '_')}`;
  const filter = glow ? `<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${glow}" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 128 128" fill="none" stroke="${color}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"${title ? ' role="img"' : ' aria-hidden="true"'}>${title ? `<title>${title}</title>` : ''}${filter}<path d="${icon.d}"${glow ? ` filter="url(#${id})"` : ''}/></svg>`;
}
