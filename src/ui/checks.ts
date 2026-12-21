// "What we checked" and "What WARP can't tell you", in the How WARP works window.
// The numbers come from roadCheck.json and stormCheck.json, written by the check scripts
// in scripts/. Never type a result in here by hand: change the script and run it again.

import roadCheck from '../weather/roadCheck.json';
import stormCheck from '../weather/stormCheck.json';
import { getElement } from './dom';

const LIMITS = [
  'WARP is only as good as the forecast. If the forecast misses freezing rain, so does WARP.',
  'It estimates road temperature from forecasts. It does not read sensors on your road.',
  `It is less exact in the mountains. In Colorado, road temperature was typically ${roadCheck.byState.CO.medianErrorF}°F off.`,
  'It does not know where crews have already plowed or salted, or how much traffic there is.',
  'Salt totals are a single pass at published rates. A long storm needs more.',
  'A low-risk road can still be slick. Always follow official warnings and what you see.',
];

export function fillChecks(): void {
  const c = roadCheck;
  getElement('check-sensors', HTMLLIElement).textContent =
    `Road temperature: compared with ${c.stations} real pavement sensors in Minnesota, Wisconsin, Iowa and ` +
    `Colorado for ${c.hours.toLocaleString('en-US')} hours of winter 2023–24. WARP was typically within ` +
    `${c.medianErrorF}°F, and caught ${c.frozenCaught}% of the hours when the pavement was at or below freezing. ` +
    `Air temperature alone was typically ${c.airTempOnly.medianErrorF}°F off.`;
  const s = stormCheck;
  getElement('check-storm', HTMLLIElement).textContent =
    `A real storm: in the April 2023 Montréal ice storm, the airport reported freezing rain in ` +
    `${s.freezingRainHours} separate hours. WARP rated an ordinary road there medium or high in ${s.warnedHours} of ` +
    `them, starting ${s.firstWarningHoursLate} hours after the first report. The saved forecast expected the ` +
    `freezing rain to end much sooner than it did.`;
  getElement('check-limits', HTMLUListElement).replaceChildren(
    ...LIMITS.map((limit) => {
      const li = document.createElement('li');
      li.textContent = limit;
      return li;
    })
  );
}
