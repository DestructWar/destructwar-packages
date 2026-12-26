import { createElement, type ReactElement, type SVGProps } from 'react';
import { resolveStyle, type Icon as IconData, type IconStyle } from './icon.js';

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'color' | 'strokeWidth' | 'ref' | 'children' | 'dangerouslySetInnerHTML'>, Omit<IconStyle, 'glow'> {
  icon: IconData;
}

/** Renders an icon. It follows the text color unless `color` is set. */
export function Icon({ icon, size = 24, color = 'currentColor', strokeWidth, title, ...rest }: IconProps): ReactElement {
  const style = resolveStyle({ size, color, ...(strokeWidth === undefined ? {} : { strokeWidth }) });
  return createElement(
    'svg',
    { xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 128 128', fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round', ...(title ? { role: 'img' } : { 'aria-hidden': true }), ...rest, width: style.size, height: style.size, stroke: style.color, strokeWidth: style.strokeWidth },
    title ? createElement('title', null, title) : null,
    createElement('path', { d: icon.d }),
  );
}
