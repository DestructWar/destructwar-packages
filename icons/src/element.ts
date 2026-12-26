import { resolveStyle, type Icon } from './icon.js';

/**
 * Registers a custom element, for example `<dw-icon name="user" size="32" label="Profile"></dw-icon>`.
 * Pass only the icons a page needs, or `allIcons` from the registry.
 */
export function defineIconElement(icons: readonly Icon[], tag = 'dw-icon'): void {
  const byName = new Map(icons.map((icon) => [icon.name, icon]));
  const NS = 'http://www.w3.org/2000/svg';

  class IconElement extends HTMLElement {
    static readonly observedAttributes = ['name', 'size', 'color', 'stroke-width', 'label'];
    connectedCallback(): void { this.render(); }
    attributeChangedCallback(): void { if (this.isConnected) this.render(); }

    private render(): void {
      const icon = byName.get(this.getAttribute('name') ?? '');
      if (!icon) { this.replaceChildren(); return; }
      const number = (name: string, fallback: number) => (this.hasAttribute(name) ? Number(this.getAttribute(name)) : fallback);
      let style;
      try { style = resolveStyle({ size: number('size', 24), color: this.getAttribute('color') ?? 'currentColor', strokeWidth: number('stroke-width', 8) }); } catch (error) {
        console.warn(`<${tag}>: ${(error as Error).message}`);
        style = resolveStyle({ size: 24, color: 'currentColor' });
      }
      const svg = document.createElementNS(NS, 'svg');
      const attributes = { viewBox: '0 0 128 128', width: style.size, height: style.size, fill: 'none', stroke: style.color, 'stroke-width': style.strokeWidth, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
      for (const [name, value] of Object.entries(attributes)) svg.setAttribute(name, String(value));
      const label = this.getAttribute('label');
      if (label) { svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label); } else svg.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS(NS, 'path');
      path.setAttribute('d', icon.d);
      svg.append(path);
      this.replaceChildren(svg);
    }
  }
  if (!customElements.get(tag)) customElements.define(tag, IconElement);
}
