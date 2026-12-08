// "I need help with..." cards: short, step-by-step answers for the most
// common winter emergencies, with buttons to call or open the right place.
// Based on the team's situation table in the planning doc.
//
// Same rule as advice.ts: every safety step names an official source.
// Steps without a source are practical app tips, not safety advice.

import type { IconName } from '../ui/icons';
import type { SourceId } from './advice';

export interface HelpStep {
  text: string;
  source?: SourceId;
}

export interface HelpAction {
  label: string;
  href: string; // tel: link or web page
  urgent?: boolean; // red button (911)
}

export interface HelpTopic {
  id: string;
  title: string;
  icon: IconName; // line icon shown next to the title (see ui/icons.ts)
  steps: HelpStep[];
  actions: HelpAction[];
  /** Show a "go to the Get ready checklist" button. */
  linkToChecklist?: boolean;
}

const CALL_911: HelpAction = { label: 'Call 911', href: 'tel:911', urgent: true };
const CALL_211: HelpAction = { label: 'Call 211', href: 'tel:211' };

export const HELP_TOPICS: HelpTopic[] = [
  {
    id: 'storm',
    title: 'A storm is coming',
    icon: 'cloudSnow',
    steps: [
      { text: 'A watch means get ready: dangerous winter weather is possible. A warning means take action: it is happening now or about to.', source: 'nwsAlerts' },
      { text: 'Gather supplies to stay home for several days without power: water, food, medicines, flashlights, blankets and charged power banks.', source: 'ready' },
      { text: 'Plan to stay off the roads once it starts.', source: 'ready' },
    ],
    actions: [],
    linkToChecklist: true,
  },
  {
    id: 'power',
    title: 'I lost power or heat',
    icon: 'power',
    steps: [
      { text: 'Report the outage to your power company. Their number is usually on your bill.' },
      { text: 'If it is very cold inside, go to a community place with power, such as a warming center.', source: 'readyPower' },
      { text: 'Use your backup plan for powered medical devices and medicines that need a fridge.', source: 'readyPower' },
      { text: 'Keep the fridge and freezer closed.', source: 'readyPower' },
      { text: 'Never heat your home with a gas stove or oven.', source: 'readyPower' },
      { text: 'Generators go outside only, at least 20 feet from windows, doors and attached garages.', source: 'ready' },
      { text: 'If a carbon monoxide alarm goes off: get everyone outside to fresh air right away, then call 911. Don’t look for the source.', source: 'cpscCO' },
    ],
    actions: [CALL_211, CALL_911],
  },
  {
    id: 'warm',
    title: 'I need somewhere warm',
    icon: 'house',
    steps: [
      { text: 'Call 211 to find warming centers and overnight shelters near you.', source: 'info211' },
      { text: 'Check with local officials about heating locations open near you.', source: 'readyPower' },
      { text: 'Before you go, ask about opening hours, wheelchair access, pets and rides.' },
    ],
    actions: [CALL_211, { label: 'Search 211.org', href: 'https://www.211.org' }],
  },
  {
    id: 'driving',
    title: 'I need to drive, or I’m stuck',
    icon: 'car',
    steps: [
      { text: 'Stay off the roads if you can.', source: 'ready' },
      { text: 'Before you leave, check official road conditions (511NY in New York, or your state’s 511 service).' },
      { text: 'If you are stuck, stay in your vehicle. Run the engine about 10 minutes each hour for heat, and open a window a little.', source: 'readyCar' },
      { text: 'Keep the exhaust pipe clear of snow.', source: 'redCross' },
      { text: 'If you are in danger, call 911. Say the road you are on and the nearest mile marker, street name or landmark so help finds you faster.', source: 'michiganPolice' },
    ],
    actions: [
      CALL_911,
      { label: '511NY road conditions', href: 'https://511ny.org' },
      { label: 'Other states', href: 'https://www.fhwa.dot.gov/trafficinfo/' },
    ],
  },
  {
    id: 'cold',
    title: 'Someone may be dangerously cold',
    icon: 'cold',
    steps: [
      { text: 'Warning signs: shivering, exhaustion, confusion, fumbling hands, memory loss, slurred speech or drowsiness. Babies may have bright red, cold skin and very low energy.', source: 'cdc' },
      { text: 'Hypothermia is a medical emergency. Get medical help as soon as possible, and right away if their temperature is below 95°F.', source: 'cdc' },
      { text: 'While you wait: move them to a warm room, take off wet clothes, and warm them under dry layers of blankets and clothing.', source: 'cdc' },
      { text: 'Warm drinks can help if they are awake. No alcohol, and never give drinks to someone who is unconscious.', source: 'cdc' },
    ],
    actions: [CALL_911],
  },
];
