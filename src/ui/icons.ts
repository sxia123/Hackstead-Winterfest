// Line icons from Lucide (https://lucide.dev, ISC license), so every icon in
// the app has the same thin, consistent style instead of emoji.
//
// Use: icon('snowflake') returns an <svg> element ready to append.
// To add one, import it below and give it a short name in ICONS.

import {
  Building2,
  Car,
  ChevronRight,
  CircleCheck,
  Clock,
  CloudHail,
  CloudSnow,
  Crosshair,
  ExternalLink,
  House,
  MapPin,
  Moon,
  MountainSnow,
  Phone,
  Play,
  PlugZap,
  Snowflake,
  Sun,
  Thermometer,
  ThermometerSnowflake,
  TriangleAlert,
  Wind,
  X,
  createElement,
} from 'lucide';

const ICONS = {
  building: Building2,
  car: Car,
  chevron: ChevronRight,
  check: CircleCheck,
  clock: Clock,
  freezingRain: CloudHail,
  cloudSnow: CloudSnow,
  locate: Crosshair,
  external: ExternalLink,
  house: House,
  pin: MapPin,
  moon: Moon,
  depth: MountainSnow,
  phone: Phone,
  play: Play,
  power: PlugZap,
  snowflake: Snowflake,
  sun: Sun,
  thermometer: Thermometer,
  cold: ThermometerSnowflake,
  alert: TriangleAlert,
  wind: Wind,
  close: X,
} as const;

export type IconName = keyof typeof ICONS;

export function icon(name: IconName, size = 18, strokeWidth = 1.75): SVGElement {
  const svg = createElement(ICONS[name], {
    width: size,
    height: size,
    'stroke-width': strokeWidth,
    'aria-hidden': 'true',
  });
  svg.classList.add('icon');
  return svg;
}

export function iconHtml(name: IconName, size = 16, strokeWidth = 1.8): string {
  return icon(name, size, strokeWidth).outerHTML;
}

/**
 * Fill every element inside `root` that has data-icon="name" with that icon.
 * Lets index.html say where an icon goes without pasting SVG code there.
 * Optional data-icon-size="22" sets the size.
 */
export function fillIcons(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-icon]').forEach((el) => {
    if (el.querySelector('svg.icon')) return; // already filled
    const size = Number(el.dataset.iconSize) || 18;
    el.prepend(icon(el.dataset.icon as IconName, size));
  });
}
