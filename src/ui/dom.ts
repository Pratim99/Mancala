/**
 * Small DOM helpers shared by the UI modules: typed element factories for
 * HTML and SVG, child clearing, and a promise-based sleep for animations.
 * Nothing here knows about the game.
 */

/** The SVG namespace, needed for createElementNS. */
export const SVG_NS = 'http://www.w3.org/2000/svg';

/** Attribute map accepted by the element factories. Undefined values are skipped. */
export type Attrs = Record<string, string | number | undefined>;

/** Copies every defined attribute in `attrs` onto `el`. */
function setAttrs(el: Element, attrs: Attrs): void {
  for (const [key, value] of Object.entries(attrs)) {
    if (value !== undefined) el.setAttribute(key, String(value));
  }
}

/**
 * Creates an SVG element with the given attributes and optionally appends it
 * to `parent`. Returns the new element, typed by its tag name.
 */
export function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  parent?: Element,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  setAttrs(el, attrs);
  if (parent) parent.appendChild(el);
  return el;
}

/**
 * Creates an HTML element with attributes and children (strings become text
 * nodes). Returns the new element, typed by its tag name.
 */
export function htmlEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  setAttrs(el, attrs);
  for (const child of children) el.append(child);
  return el;
}

/** Removes every child node of `el`. */
export function clearChildren(el: Element): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

/** Resolves after `ms` milliseconds; used to pace animations and AI moves. */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Looks up an element by id and throws a clear error if it is missing. */
export function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}
