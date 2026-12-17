/**
 * Shared SVG <defs> for the board: the procedural walnut-grain and lacquer
 * filters, the inset shadow used for carved cups, gold, brass and enamel
 * gradients, glow, and the glass/pearl bead gradients. Everything is generated from
 * SVG primitives so the game needs no image files.
 */
import { svgEl } from '../../dom';

/** Ids of every paint server and filter defined here, so callers avoid typos. */
export const DEF = {
  wood: 'fw-wood',
  woodRail: 'fw-wood-rail',
  lacquer: 'fw-lacquer',
  inset: 'fw-inset',
  insetSoft: 'fw-inset-soft',
  glow: 'fw-glow',
  engrave: 'fw-engrave',
  gold: 'fw-gold',
  sheen: 'fw-sheen',
  cupShade: 'fw-cup-shade',
  cupRim: 'fw-cup-rim',
  brassRim: 'fw-brass-rim',
  brassDish: 'fw-brass-dish',
  enamelCrimson: 'fw-enamel-crimson',
  enamelEmerald: 'fw-enamel-emerald',
  enamelGlint: 'fw-enamel-glint',
  beadDark: 'fw-bead-dark',
  beadLight: 'fw-bead-light',
  beadShadow: 'fw-bead-shadow',
  beadIris: 'fw-bead-iris',
  frameBevel: 'fw-frame-bevel',
} as const;

/** Returns `url(#id)` for use in fill, stroke and filter attributes. */
export function ref(id: string): string {
  return `url(#${id})`;
}

/**
 * Markup for all definitions. Filters use user-space coordinates of the
 * 1000-unit viewBox, so grain and fleck sizes are stable at any zoom.
 */
const DEFS_MARKUP = `
  <!-- Walnut: long horizontal fibres warped by a slow noise field, mapped to the same warm
       oiled-walnut browns as the 3D board (three/walnut.ts), plus pores. The frame rails use a
       second seed so their grain does not run on from the panel's. -->
  ${walnutFilter(DEF.wood, 7)}
  ${walnutFilter(DEF.woodRail, 31)}

  <!-- Royal-blue lacquer: slow clouds of depth and a sparse sparkle of metallic flecks. -->
  <filter id="${DEF.lacquer}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
    <feTurbulence type="fractalNoise" baseFrequency="0.012" numOctaves="3" seed="4" result="cloud"/>
    <feColorMatrix in="cloud" type="matrix"
      values="0 0 0 0 0.2  0 0 0 0 0.28  0 0 0 0 0.62  0.9 0 0 0 -0.38" result="clouds"/>
    <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="1" seed="9" result="fleck"/>
    <feColorMatrix in="fleck" type="matrix"
      values="0 0 0 0 0.75  0 0 0 0 0.82  0 0 0 0 1  7 0 0 0 -4.9" result="flecks"/>
    <feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="clouds"/><feMergeNode in="flecks"/></feMerge>
    <feComposite in2="SourceGraphic" operator="in"/>
  </filter>

  <!-- Inner shadow: makes a filled shape read as a carved / recessed hollow. -->
  <filter id="${DEF.inset}" x="-15%" y="-15%" width="130%" height="130%">
    <feComponentTransfer in="SourceAlpha" result="inverse"><feFuncA type="table" tableValues="1 0"/></feComponentTransfer>
    <feOffset in="inverse" dx="0" dy="6" result="offset"/>
    <feGaussianBlur in="offset" stdDeviation="4.5" result="blur"/>
    <feFlood flood-color="#070302" flood-opacity="0.75"/>
    <feComposite in2="blur" operator="in" result="shadow"/>
    <feComposite in="shadow" in2="SourceAlpha" operator="in" result="inner"/>
    <feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="inner"/></feMerge>
  </filter>
  <filter id="${DEF.insetSoft}" x="-5%" y="-5%" width="110%" height="110%">
    <feComponentTransfer in="SourceAlpha" result="inverse"><feFuncA type="table" tableValues="1 0"/></feComponentTransfer>
    <feOffset in="inverse" dx="0" dy="3" result="offset"/>
    <feGaussianBlur in="offset" stdDeviation="5" result="blur"/>
    <feFlood flood-color="#02030c" flood-opacity="0.85"/>
    <feComposite in2="blur" operator="in" result="shadow"/>
    <feComposite in="shadow" in2="SourceAlpha" operator="in" result="inner"/>
    <feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="inner"/></feMerge>
  </filter>

  <!-- Soft golden glow for highlights. -->
  <filter id="${DEF.glow}" x="-50%" y="-50%" width="200%" height="200%">
    <feGaussianBlur in="SourceGraphic" stdDeviation="3.5" result="b"/>
    <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
  </filter>

  <!-- Gilded inlay: a dark cut edge just below each gold letter. -->
  <filter id="${DEF.engrave}" x="-20%" y="-20%" width="140%" height="140%">
    <feOffset in="SourceAlpha" dx="0" dy="1.3" result="lipOff"/>
    <feFlood flood-color="#0b0502" flood-opacity="0.85"/>
    <feComposite in2="lipOff" operator="in" result="lip"/>
    <feMerge><feMergeNode in="lip"/><feMergeNode in="SourceGraphic"/></feMerge>
  </filter>

  <linearGradient id="${DEF.gold}" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#fbe7a6"/>
    <stop offset="0.35" stop-color="#d9aa45"/>
    <stop offset="0.6" stop-color="#a27520"/>
    <stop offset="1" stop-color="#f0cd76"/>
  </linearGradient>

  <!-- Varnish sheen laid over the whole board. -->
  <linearGradient id="${DEF.sheen}" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#ffe6c4" stop-opacity="0.16"/>
    <stop offset="0.35" stop-color="#ffe6c4" stop-opacity="0.02"/>
    <stop offset="0.7" stop-color="#000000" stop-opacity="0.05"/>
    <stop offset="1" stop-color="#000000" stop-opacity="0.25"/>
  </linearGradient>
  <linearGradient id="${DEF.frameBevel}" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#f3c995" stop-opacity="0.45"/>
    <stop offset="0.5" stop-color="#f3c995" stop-opacity="0.05"/>
    <stop offset="1" stop-color="#000" stop-opacity="0.5"/>
  </linearGradient>

  <radialGradient id="${DEF.cupShade}" cx="0.5" cy="0.56" r="0.55">
    <stop offset="0" stop-color="#1c0d05" stop-opacity="0.1"/>
    <stop offset="0.75" stop-color="#1c0d05" stop-opacity="0.24"/>
    <stop offset="1" stop-color="#0c0502" stop-opacity="0.45"/>
  </radialGradient>
  <linearGradient id="${DEF.cupRim}" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#000" stop-opacity="0.35"/>
    <stop offset="0.55" stop-color="#ffd9a8" stop-opacity="0"/>
    <stop offset="1" stop-color="#ffd9a8" stop-opacity="0.6"/>
  </linearGradient>
  <!-- Brass cups on the ring: a polished rolled rim, lit from the upper left, around a darker
       concave dish (light catches the far, lower-right wall of a hollow). -->
  <linearGradient id="${DEF.brassRim}" x1="0.15" y1="0.1" x2="0.85" y2="0.9">
    <stop offset="0" stop-color="#ffe9a8"/>
    <stop offset="0.4" stop-color="#d4a24a"/>
    <stop offset="1" stop-color="#7a5418"/>
  </linearGradient>
  <radialGradient id="${DEF.brassDish}" cx="0.62" cy="0.66" r="0.75">
    <stop offset="0" stop-color="#c89640"/>
    <stop offset="0.55" stop-color="#8a6224"/>
    <stop offset="1" stop-color="#4a3210"/>
  </radialGradient>

  <!-- Enamel wells: deep glazed colour, brighter where the glaze catches the light. -->
  <radialGradient id="${DEF.enamelCrimson}" cx="0.4" cy="0.36" r="0.7">
    <stop offset="0" stop-color="#c63345"/>
    <stop offset="0.45" stop-color="#860f1e"/>
    <stop offset="1" stop-color="#3e040b"/>
  </radialGradient>
  <radialGradient id="${DEF.enamelEmerald}" cx="0.4" cy="0.36" r="0.7">
    <stop offset="0" stop-color="#36a878"/>
    <stop offset="0.45" stop-color="#0c6a45"/>
    <stop offset="1" stop-color="#022b1b"/>
  </radialGradient>
  <radialGradient id="${DEF.enamelGlint}" cx="0.5" cy="0.5" r="0.5">
    <stop offset="0" stop-color="#ffffff" stop-opacity="0.85"/>
    <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
  </radialGradient>

  <!-- Beads: onyx glass and pearl spheres, lit from the upper left. -->
  <radialGradient id="${DEF.beadDark}" cx="0.36" cy="0.3" r="0.78">
    <stop offset="0" stop-color="#9196a3"/>
    <stop offset="0.16" stop-color="#3d4049"/>
    <stop offset="0.55" stop-color="#101116"/>
    <stop offset="0.88" stop-color="#050507"/>
    <stop offset="1" stop-color="#2a2c36"/>
  </radialGradient>
  <radialGradient id="${DEF.beadLight}" cx="0.36" cy="0.3" r="0.8">
    <stop offset="0" stop-color="#ffffff"/>
    <stop offset="0.3" stop-color="#fbf5e6"/>
    <stop offset="0.7" stop-color="#e2d5bb"/>
    <stop offset="0.92" stop-color="#b8a57f"/>
    <stop offset="1" stop-color="#cdbb98"/>
  </radialGradient>
  <linearGradient id="${DEF.beadIris}" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#ffd6e6" stop-opacity="0"/>
    <stop offset="0.55" stop-color="#f6c9e0" stop-opacity="0.22"/>
    <stop offset="0.8" stop-color="#bfe3f2" stop-opacity="0.25"/>
    <stop offset="1" stop-color="#bfe3f2" stop-opacity="0"/>
  </linearGradient>
  <radialGradient id="${DEF.beadShadow}" cx="0.5" cy="0.5" r="0.5">
    <stop offset="0" stop-color="#000" stop-opacity="0.6"/>
    <stop offset="1" stop-color="#000" stop-opacity="0"/>
  </radialGradient>
`;

/**
 * Markup for one walnut-grain filter. `seed` picks the grain pattern, so
 * pieces cut from "different boards" (panel and frame rails) do not match.
 */
function walnutFilter(id: string, seed: number): string {
  return `
  <filter id="${id}" x="-2%" y="-2%" width="104%" height="104%" color-interpolation-filters="sRGB">
    <feTurbulence type="fractalNoise" baseFrequency="0.0032 0.11" numOctaves="4" seed="${seed}" result="grain"/>
    <feTurbulence type="fractalNoise" baseFrequency="0.004 0.009" numOctaves="2" seed="${seed + 14}" result="warp"/>
    <feDisplacementMap in="grain" in2="warp" scale="30" xChannelSelector="R" yChannelSelector="G" result="wavy"/>
    <feColorMatrix in="wavy" type="matrix"
      values="2.4 0 0 0 -0.7  2.4 0 0 0 -0.7  2.4 0 0 0 -0.7  0 0 0 0 1" result="gray"/>
    <feComponentTransfer in="gray" result="wood">
      <feFuncR type="table" tableValues="0.27 0.40 0.33 0.50 0.38 0.58 0.44"/>
      <feFuncG type="table" tableValues="0.165 0.255 0.205 0.325 0.245 0.385 0.285"/>
      <feFuncB type="table" tableValues="0.10 0.165 0.13 0.21 0.155 0.255 0.18"/>
    </feComponentTransfer>
    <feTurbulence type="fractalNoise" baseFrequency="0.6 0.035" numOctaves="2" seed="${seed + 4}" result="pores"/>
    <feColorMatrix in="pores" type="matrix"
      values="0 0 0 0 0.06  0 0 0 0 0.035  0 0 0 0 0.02  -1.4 0 0 0 0.55" result="poreShade"/>
    <feComposite in="poreShade" in2="wood" operator="over" result="woodPores"/>
    <feComposite in="woodPores" in2="SourceGraphic" operator="in"/>
  </filter>`;
}

/** Builds the <defs> element holding every filter and gradient listed in DEF. */
export function buildDefs(): SVGDefsElement {
  const defs = svgEl('defs');
  defs.innerHTML = DEFS_MARKUP;
  return defs;
}
