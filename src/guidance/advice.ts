// The "What should I do?" checklists: what to do before, during and after a
// winter storm, for three kinds of users.
//
// RULE FOR THE TEAM: every safety tip must come from an official or
// well-known source, listed in SOURCES and named on the tip. Don't add
// medical or safety advice from memory. Tips without a source are app
// planning suggestions only (e.g. "use the red roads on the map").
//
// `when` says which conditions make a tip relevant (see Hazard in
// conditions.ts). 'any' tips always show.

import type { Hazard } from './conditions';

export type Phase = 'prepare' | 'during' | 'after';
export type Audience = 'me' | 'community' | 'crews';

export const PHASES: { id: Phase; label: string }[] = [
  { id: 'prepare', label: 'Get ready' },
  { id: 'during', label: 'During' },
  { id: 'after', label: 'After' },
];

export const AUDIENCES: { id: Audience; label: string }[] = [
  { id: 'me', label: 'Me & family' },
  { id: 'community', label: 'Neighbors' },
  { id: 'crews', label: 'Road crews' },
];

export const SOURCES = {
  ready: { name: 'Ready.gov: Winter Weather', url: 'https://www.ready.gov/winter-weather' },
  readyCar: { name: 'Ready.gov: Winter Ready', url: 'https://www.ready.gov/winter-ready' },
  readyPower: { name: 'Ready.gov: Power Outages', url: 'https://www.ready.gov/power-outages' },
  nws: { name: 'National Weather Service: Winter Safety', url: 'https://www.weather.gov/safety/winter' },
  cdc: { name: 'CDC: Hypothermia and Frostbite', url: 'https://www.cdc.gov/winter-weather/prevention/index.html' },
  redCrossPipes: {
    name: 'American Red Cross: Frozen Pipes',
    url: 'https://www.redcross.org/get-help/how-to-prepare-for-emergencies/types-of-emergencies/winter-storm/frozen-pipes.html',
  },
  nwsBridges: {
    name: 'National Weather Service: Why Bridges Freeze First',
    url: 'https://www.weather.gov/wrn/winter-driving-sm',
  },
  redCross: {
    name: 'American Red Cross: Winter Storms',
    url: 'https://www.redcross.org/get-help/how-to-prepare-for-emergencies/types-of-emergencies/winter-storm.html',
  },
  fireMarshal: {
    name: 'Massachusetts Fire Marshal: Keep Vents Clear of Snow',
    url: 'https://www.mass.gov/news/winter-weather-advisory-check-co-alarms-and-keep-vents-clear-of-snow',
  },
  hydrants: {
    name: 'Michigan Bureau of Fire Services: Keep Hydrants Clear',
    url: 'https://michigan.gov/lara/news-releases/2018/02/12/michiganders-urged-to-keep-fire-hydrants-and-emergency-exits-clear-of-snow',
  },
  osha: { name: 'OSHA: Cold Stress Guide', url: 'https://www.osha.gov/emergency-preparedness/guides/cold-stress' },
  fhwa: { name: 'FHWA: Anti-Icing Manual of Practice', url: 'https://www.fhwa.dot.gov/reports/mopeap/mop0296a.htm' },
  info211: { name: '211: Local help', url: 'https://www.211.org' },
  nwsAlerts: { name: 'National Weather Service: Watch, Warning, Advisory', url: 'https://www.weather.gov/lwx/warningsdefined' },
  cpscCO: {
    name: 'U.S. Consumer Product Safety Commission: Carbon Monoxide',
    url: 'https://www.cpsc.gov/Safety-Education/Safety-Education-Centers/Carbon-Monoxide-Information-Center/Carbon-Monoxide-Questions-and-Answers',
  },
  michiganPolice: {
    name: 'Michigan State Police: Winter Driving Emergencies',
    url: 'https://www.michigan.gov/msp/divisions/ohsp/safety-programs/winter-driving/know-how-to-handle-winter-driving-emergencies',
  },
} as const;

export type SourceId = keyof typeof SOURCES;

export interface Tip {
  id: string; // stable id, used to remember checked boxes
  phase: Phase;
  audience: Audience;
  when: (Hazard | 'any')[];
  text: string;
  source?: SourceId;
}

export const TIPS: Tip[] = [
  // ----- Me & family: get ready -----
  { id: 'me-alerts', phase: 'prepare', audience: 'me', when: ['any'], source: 'ready',
    text: 'Sign up for your local emergency alerts, and keep a battery-powered or hand-crank radio.' },
  { id: 'me-supplies', phase: 'prepare', audience: 'me', when: ['any'], source: 'ready',
    text: 'Have supplies to stay home for several days without power: water, food that needs no cooking, medicines, flashlights and extra batteries.' },
  { id: 'me-needs', phase: 'prepare', audience: 'me', when: ['any'], source: 'ready',
    text: 'Plan for everyone’s needs, including medicines, baby supplies and pets.' },
  { id: 'me-alarms', phase: 'prepare', audience: 'me', when: ['any'], source: 'ready',
    text: 'Test your smoke and carbon monoxide alarms and make sure they have backup batteries.' },
  { id: 'me-carkit', phase: 'prepare', audience: 'me', when: ['any'], source: 'ready',
    text: 'Keep a winter kit in your car: jumper cables, sand or kitty litter, a flashlight, warm clothes, blankets, water and snacks. Keep the gas tank full.' },
  { id: 'me-stayhome', phase: 'prepare', audience: 'me', when: ['heavySnow', 'freezingRain'], source: 'ready',
    text: 'Plan to stay home once the storm starts. Do errands and trips before it arrives.' },
  { id: 'me-charge', phase: 'prepare', audience: 'me', when: ['freezingRain', 'heavySnow'], source: 'readyPower',
    text: 'Charge phones and power banks now. Ice and heavy snow can knock out power.' },
  { id: 'me-pipes', phase: 'prepare', audience: 'me', when: ['cold'], source: 'redCrossPipes',
    text: 'Help keep pipes from freezing: open cabinet doors under sinks, and let cold water drip from faucets on exposed pipes.' },

  // ----- Me & family: during -----
  { id: 'me-roads', phase: 'during', audience: 'me', when: ['snow', 'ice'], source: 'ready',
    text: 'Stay off the roads if you can.' },
  { id: 'me-stuck', phase: 'during', audience: 'me', when: ['snow', 'ice'], source: 'readyCar',
    text: 'If you get stuck in your car, stay inside it. Run the engine about 10 minutes each hour for heat, and open a window a little to avoid carbon monoxide.' },
  { id: 'me-layers', phase: 'during', audience: 'me', when: ['any'], source: 'ready',
    text: 'Limit time outside. If you go out, wear layers, a hat and gloves, and stay dry.' },
  { id: 'me-hypothermia', phase: 'during', audience: 'me', when: ['cold', 'snow'], source: 'cdc',
    text: 'Know the signs of hypothermia: shivering, exhaustion, confusion, fumbling hands, memory loss, slurred speech or drowsiness. Babies may have bright red, cold skin and very low energy. A body temperature below 95°F needs medical help right away.' },
  { id: 'me-frostbite', phase: 'during', audience: 'me', when: ['cold'], source: 'cdc',
    text: 'Know the signs of frostbite: redness or pain, then white or grayish-yellow skin that feels firm, waxy or numb.' },
  { id: 'me-generator', phase: 'during', audience: 'me', when: ['freezingRain', 'heavySnow', 'cold'], source: 'ready',
    text: 'Never run a generator, grill or camp stove inside your home, basement or garage, even with doors open. Keep generators outside, at least 20 feet from windows, doors and attached garages.' },
  { id: 'me-oven', phase: 'during', audience: 'me', when: ['any'], source: 'ready',
    text: 'Never heat your home with a gas stove or oven.' },

  // ----- Me & family: after -----
  { id: 'me-shovel', phase: 'after', audience: 'me', when: ['snow'], source: 'ready',
    text: 'Shovel slowly and take breaks. Overdoing it can cause a heart attack.' },
  { id: 'me-vents', phase: 'after', audience: 'me', when: ['snow'], source: 'fireMarshal',
    text: 'Clear snow away from your furnace, dryer and other outside vents so carbon monoxide can’t build up inside.' },
  { id: 'me-blackice', phase: 'after', audience: 'me', when: ['snow', 'ice'], source: 'nwsBridges',
    text: 'Bridges freeze before roads. If a bridge might be icy, slow down before you reach it, not on it.' },
  { id: 'me-frostbite-aid', phase: 'after', audience: 'me', when: ['cold'], source: 'cdc',
    text: 'Frostbite first aid: if you can’t get medical care right away and there are no signs of hypothermia, put the area in warm (not hot) water. Don’t rub or massage it.' },
  { id: 'me-fridge', phase: 'after', audience: 'me', when: ['freezingRain', 'heavySnow'], source: 'readyPower',
    text: 'If the power is out, keep the fridge and freezer closed to keep food cold longer.' },

  // ----- Neighbors / community -----
  { id: 'co-plan', phase: 'prepare', audience: 'community', when: ['any'], source: 'ready',
    text: 'Make a plan to check on neighbors, especially older adults, people living alone and families with young children.' },
  { id: 'co-warming', phase: 'prepare', audience: 'community', when: ['any'], source: 'info211',
    text: 'Find out where your nearest warming center is. Call 211 for local help and shelters.' },
  { id: 'co-check', phase: 'during', audience: 'community', when: ['any'], source: 'ready',
    text: 'Check on neighbors by phone. Older adults, children and people who are sick are at greater risk in winter storms.' },
  { id: 'co-hydrant', phase: 'after', audience: 'community', when: ['snow'], source: 'hydrants',
    text: 'Keep fire hydrants near you clear of snow and ice so firefighters can find and use them quickly.' },
  { id: 'co-help', phase: 'after', audience: 'community', when: ['snow', 'cold'], source: 'redCross',
    text: 'Check on neighbors again after the storm, and help anyone who can’t clear their own steps or vents.' },

  // ----- Road crews & responders -----
  { id: 'cr-antiice', phase: 'prepare', audience: 'crews', when: ['snow', 'ice'], source: 'fhwa',
    text: 'Pre-treat roads before the storm when you can (anti-icing). It stops snow and ice from bonding to the pavement and takes less material than breaking up ice later.' },
  { id: 'cr-bridges', phase: 'prepare', audience: 'crews', when: ['snow', 'ice'], source: 'nwsBridges',
    text: 'Plan to treat bridges and overpasses early. With cold air above and below, they freeze before other roads.' },
  { id: 'cr-map', phase: 'prepare', audience: 'crews', when: ['any'],
    text: 'Zoom in to your town and tap “Show roads here” to list the roads most likely to ice. Treat red roads first.' },
  { id: 'cr-salt', phase: 'prepare', audience: 'crews', when: ['any'],
    text: 'Check salt amounts against your agency’s application-rate chart. This app’s numbers are planning estimates.' },
  { id: 'cr-breaks', phase: 'prepare', audience: 'crews', when: ['cold', 'snow'], source: 'osha',
    text: 'Plan shifts for the cold: frequent short breaks in warm, dry places, and at least three loose layers of clothing.' },
  { id: 'cr-priority', phase: 'during', audience: 'crews', when: ['snow', 'ice'],
    text: 'Keep routes to hospitals, fire and police stations open first, then the red (high-risk) roads on the map.' },
  { id: 'cr-buddy', phase: 'during', audience: 'crews', when: ['cold', 'snow'], source: 'osha',
    text: 'Use a buddy system to watch for cold stress. Warm, sweet drinks without alcohol help.' },
  { id: 'cr-refreeze', phase: 'after', audience: 'crews', when: ['snow', 'ice'],
    text: 'Re-check the red and yellow roads on the map when temperatures drop overnight. Wet roads can refreeze.' },
  { id: 'cr-lines', phase: 'after', audience: 'crews', when: ['freezingRain'], source: 'redCross',
    text: 'Stay away from damaged or fallen power lines, and keep the public away from them too.' },
];

/** Tips for this phase and audience that matter for the current conditions. */
export function tipsFor(phase: Phase, audience: Audience, hazards: Set<Hazard>): Tip[] {
  return TIPS.filter(
    (tip) =>
      tip.phase === phase &&
      tip.audience === audience &&
      tip.when.some((w) => w === 'any' || hazards.has(w))
  );
}
