// Published state DOT & Canadian provincial winter salt application-rate
// charts and procedures (50 US states + DC + 13 Canadian provinces/territories).
//
// IMPORTANT: Never invent salt rate numbers. Every rate bracket below comes
// from a published state DOT manual, FHWA manual, or Clear Roads guidebook,
// with its source cited on the profile and state entry.
//
// Units:
//   1 lb/lane-mile = 0.28184923 kg/lane-km (0.45359237 kg / 1.609344 km)

import type { RiskLevel } from './risk';

export type SaltMethod = 'prewet' | 'dry';

export const LB_PER_MILE_TO_KG_PER_KM = 0.45359237 / 1.609344;

export interface RateBracket {
  /** Minimum pavement/adjusted air temperature (°F) for this bracket. */
  minTempF: number;
  label: string;
  /** Pre-wetted solid NaCl range in lb/lane-mile, or null if straight NaCl is not recommended. */
  prewetLbPerLaneMi: [number, number] | null;
  /** Dry solid NaCl range in lb/lane-mile, or null if dry salt is not recommended. */
  dryLbPerLaneMi: [number, number] | null;
  /** Typical liquid anti-icing NaCl brine range in gallons/lane-mile (reference). */
  brineGalPerLaneMi: [number, number] | null;
  note: string;
}

export interface RateProfile {
  id: string;
  title: string;
  sourceName: string;
  sourceUrl: string;
  /** Brackets ordered from warmest to coldest. */
  brackets: RateBracket[];
}

export interface StateProcedure {
  code: string;
  name: string;
  agency: string;
  profileId: keyof typeof RATE_PROFILES;
  brinePolicy: string;
  coldPolicy: string;
  priorityPolicy: string;
  /** Extra lb/lane-mi on Priority 1 routes (e.g. MaineDOT P1 corridors). */
  highPriorityBonusLb?: number;
  sourceName: string;
  sourceUrl: string;
}

export const RATE_PROFILES = {
  clear_roads: {
    id: 'clear_roads',
    title: 'Clear Roads / FHWA Standard Matrix',
    sourceName: 'Clear Roads: Material Application Methodologies Guidebook & FHWA Anti-Icing Manual',
    sourceUrl: 'https://clearroads.org/',
    brackets: [
      {
        minTempF: 30,
        label: '30°F and above',
        prewetLbPerLaneMi: [110, 150],
        dryLbPerLaneMi: [120, 160],
        brineGalPerLaneMi: [20, 40],
        note: 'Plow first; use lower end for light snow/short routes, higher end for freezing rain or bridges.',
      },
      {
        minTempF: 25,
        label: '25°F to 30°F',
        prewetLbPerLaneMi: [125, 175],
        dryLbPerLaneMi: [160, 200],
        brineGalPerLaneMi: [40, 60],
        note: 'Standard salt melting range; increase toward upper end if precipitation is heavy.',
      },
      {
        minTempF: 20,
        label: '20°F to 25°F',
        prewetLbPerLaneMi: [175, 225],
        dryLbPerLaneMi: [200, 250],
        brineGalPerLaneMi: [50, 80],
        note: 'Pre-wetting cuts bounce/scatter and speeds up brine formation.',
      },
      {
        minTempF: 15,
        label: '15°F to 20°F',
        prewetLbPerLaneMi: [200, 250],
        dryLbPerLaneMi: [250, 300],
        brineGalPerLaneMi: null,
        note: 'Straight salt slows down; CaCl2 or MgCl2 pre-wetting blends are recommended.',
      },
      {
        minTempF: 0,
        label: '0°F to 15°F',
        prewetLbPerLaneMi: [200, 250],
        dryLbPerLaneMi: null,
        brineGalPerLaneMi: null,
        note: 'Dry rock salt not recommended (bounce/scatter). Use pre-wetted blends (CaCl2/MgCl2) or abrasives.',
      },
      {
        minTempF: -Infinity,
        label: 'Below 0°F',
        prewetLbPerLaneMi: null,
        dryLbPerLaneMi: null,
        brineGalPerLaneMi: null,
        note: 'Straight NaCl ineffective; plow mechanically and apply specialty low-temp blends or sand for traction.',
      },
    ],
  },

  ny_dot: {
    id: 'ny_dot',
    title: 'NYSDOT Snow & Ice Control Guidelines',
    sourceName: 'NYSDOT Salt Management & Snow/Ice Control Guidelines (172 lb/lane-mi state target)',
    sourceUrl: 'https://www.dot.ny.gov/',
    brackets: [
      {
        minTempF: 30,
        label: 'Above 30°F',
        prewetLbPerLaneMi: [80, 120],
        dryLbPerLaneMi: [100, 150],
        brineGalPerLaneMi: [30, 40],
        note: 'Pre-wetting or direct liquid brine anti-icing preferred to protect watersheds.',
      },
      {
        minTempF: 25,
        label: '25°F to 30°F',
        prewetLbPerLaneMi: [100, 140],
        dryLbPerLaneMi: [150, 200],
        brineGalPerLaneMi: [30, 50],
        note: 'Calibrated spreader target around 172 lb/lane-mi statewide average.',
      },
      {
        minTempF: 20,
        label: '20°F to 25°F',
        prewetLbPerLaneMi: [140, 210],
        dryLbPerLaneMi: [200, 250],
        brineGalPerLaneMi: [40, 60],
        note: 'Pre-wet salt at spinner to prevent scatter on high-speed corridors and bridges.',
      },
      {
        minTempF: 15,
        label: '15°F to 20°F',
        prewetLbPerLaneMi: [210, 280],
        dryLbPerLaneMi: [250, 350],
        brineGalPerLaneMi: [50, 80],
        note: 'Salt melting power drops sharply near 15°F; pre-treat with liquid blends.',
      },
      {
        minTempF: 0,
        label: '0°F to 15°F',
        prewetLbPerLaneMi: [300, 400],
        dryLbPerLaneMi: null,
        brineGalPerLaneMi: null,
        note: 'Dry rock salt not recommended; requires MgCl2/CaCl2 liquid blends or traction abrasives.',
      },
      {
        minTempF: -Infinity,
        label: 'Below 0°F',
        prewetLbPerLaneMi: null,
        dryLbPerLaneMi: null,
        brineGalPerLaneMi: null,
        note: 'Rock salt ineffective; use specialized low-temperature blends or abrasives on hills/bridges.',
      },
    ],
  },

  penn_dot: {
    id: 'penn_dot',
    title: 'PennDOT Publication 23, Chapter 4',
    sourceName: 'PennDOT Publication 23 (Maintenance Manual), Chapter 4: Winter Services',
    sourceUrl: 'https://www.pa.gov/agencies/penndot',
    brackets: [
      {
        minTempF: 32,
        label: '32°F or above',
        prewetLbPerLaneMi: [125, 125],
        dryLbPerLaneMi: [125, 125],
        brineGalPerLaneMi: [30, 40],
        note: 'Initial/re-application baseline 125 lb/lane-mi when freezing is imminent.',
      },
      {
        minTempF: 20,
        label: '20°F to 32°F',
        prewetLbPerLaneMi: [125, 275],
        dryLbPerLaneMi: [125, 325],
        brineGalPerLaneMi: [40, 60],
        note: 'Scale toward 325 lb/lane-mi (375 on heavy re-application) as temps fall or snow intensifies.',
      },
      {
        minTempF: 15,
        label: '15°F to 20°F',
        prewetLbPerLaneMi: [250, 325],
        dryLbPerLaneMi: [275, 375],
        brineGalPerLaneMi: null,
        note: 'Use pre-wetted salt or anti-skid/salt mixes (200–270 lb/lane-mi) on secondary hills, curves & bridges.',
      },
      {
        minTempF: -Infinity,
        label: 'Below 15°F',
        prewetLbPerLaneMi: null,
        dryLbPerLaneMi: null,
        brineGalPerLaneMi: null,
        note: 'Straight salt loses effectiveness; use anti-skid abrasives/salt blends on hills, curves & bridges.',
      },
    ],
  },

  mn_dot: {
    id: 'mn_dot',
    title: 'MnDOT Snow & Ice Control Field Handbook',
    sourceName: 'MnDOT / Minnesota LRRB Snow and Ice Control Field Handbook',
    sourceUrl: 'https://www.dot.state.mn.us/',
    brackets: [
      {
        minTempF: 32,
        label: 'Above 32°F',
        prewetLbPerLaneMi: [100, 150],
        dryLbPerLaneMi: [100, 150],
        brineGalPerLaneMi: [20, 40],
        note: 'Plow first and spot-treat intersections, bridges, and curves.',
      },
      {
        minTempF: 20,
        label: '20°F to 32°F',
        prewetLbPerLaneMi: [100, 225],
        dryLbPerLaneMi: [150, 250],
        brineGalPerLaneMi: [20, 40],
        note: 'Plow and apply pre-wetted salt or brine.',
      },
      {
        minTempF: 5,
        label: '5°F to 20°F',
        prewetLbPerLaneMi: [250, 350],
        dryLbPerLaneMi: [250, 350],
        brineGalPerLaneMi: null,
        note: 'Pre-wetting or chloride blends strongly recommended for bonding prevention.',
      },
      {
        minTempF: -Infinity,
        label: 'Below 5°F',
        prewetLbPerLaneMi: null,
        dryLbPerLaneMi: null,
        brineGalPerLaneMi: null,
        note: 'MnDOT guidance: straight salt is ineffective below 5°F; use chemical blends or sand.',
      },
    ],
  },

  nh_dot: {
    id: 'nh_dot',
    title: 'NHDOT Salt Application Guidelines',
    sourceName: 'New Hampshire DOT Winter Maintenance Salt Application Guidelines',
    sourceUrl: 'https://www.dot.nh.gov/',
    brackets: [
      {
        minTempF: 30,
        label: 'Above 30°F',
        prewetLbPerLaneMi: [150, 150],
        dryLbPerLaneMi: [150, 150],
        brineGalPerLaneMi: [30, 40],
        note: 'Warm-pavement baseline (~150 lb/lane-mi).',
      },
      {
        minTempF: 20,
        label: '20°F to 30°F',
        prewetLbPerLaneMi: [175, 250],
        dryLbPerLaneMi: [200, 275],
        brineGalPerLaneMi: [40, 60],
        note: 'Freezing rain may require 300+ lb/lane-mi to prevent glaze bonding.',
      },
      {
        minTempF: 15,
        label: '15°F to 20°F',
        prewetLbPerLaneMi: [275, 300],
        dryLbPerLaneMi: [325, 400],
        brineGalPerLaneMi: null,
        note: 'Dry salt discouraged without pre-wetting or liquid blends near 15°F.',
      },
      {
        minTempF: -Infinity,
        label: 'Below 15°F',
        prewetLbPerLaneMi: null,
        dryLbPerLaneMi: null,
        brineGalPerLaneMi: null,
        note: 'Switch to pre-wetted blends or sand/salt abrasives.',
      },
    ],
  },

  vt_trans: {
    id: 'vt_trans',
    title: 'VTrans Snow & Ice Control Plan',
    sourceName: 'Vermont Agency of Transportation (VTrans) Snow & Ice Control Plan',
    sourceUrl: 'https://vtrans.vermont.gov/',
    brackets: [
      {
        minTempF: 25,
        label: '25°F and above',
        prewetLbPerLaneMi: [100, 150],
        dryLbPerLaneMi: [125, 175],
        brineGalPerLaneMi: [30, 50],
        note: 'Pre-wetting/blends cut total chloride use.',
      },
      {
        minTempF: 20,
        label: '20°F to 25°F',
        prewetLbPerLaneMi: [200, 300],
        dryLbPerLaneMi: [200, 300],
        brineGalPerLaneMi: [40, 60],
        note: 'Standard mid-range deicing pass.',
      },
      {
        minTempF: 15,
        label: '15°F to 20°F',
        prewetLbPerLaneMi: [300, 400],
        dryLbPerLaneMi: [300, 400],
        brineGalPerLaneMi: null,
        note: 'Heavy reliance on chemical blends; >400 lb/lane-mi requires special VTrans reporting.',
      },
      {
        minTempF: -Infinity,
        label: 'Below 15°F',
        prewetLbPerLaneMi: null,
        dryLbPerLaneMi: null,
        brineGalPerLaneMi: null,
        note: 'Straight salt ineffective; switch to chemical blends or traction abrasives.',
      },
    ],
  },

  wi_dot: {
    id: 'wi_dot',
    title: 'WisDOT / Wisconsin Salt Wise Matrix',
    sourceName: 'WisDOT Winter Maintenance Guidelines & Wisconsin Salt Wise',
    sourceUrl: 'https://wisconsindot.gov/',
    brackets: [
      {
        minTempF: 30,
        label: '30°F and above',
        prewetLbPerLaneMi: [100, 150],
        dryLbPerLaneMi: [150, 200],
        brineGalPerLaneMi: [20, 40],
        note: 'Plow first; use pre-wetted salt or direct brine.',
      },
      {
        minTempF: 25,
        label: '25°F to 30°F',
        prewetLbPerLaneMi: [150, 200],
        dryLbPerLaneMi: [200, 250],
        brineGalPerLaneMi: [30, 50],
        note: 'Standard deicing bracket.',
      },
      {
        minTempF: 20,
        label: '20°F to 25°F',
        prewetLbPerLaneMi: [200, 250],
        dryLbPerLaneMi: [250, 300],
        brineGalPerLaneMi: [40, 60],
        note: 'WisDOT routine single-pass cap is 300 lb/lane-mi.',
      },
      {
        minTempF: 15,
        label: '15°F to 20°F',
        prewetLbPerLaneMi: [250, 300],
        dryLbPerLaneMi: [300, 350],
        brineGalPerLaneMi: null,
        note: 'Pre-wetting at spinner strongly recommended.',
      },
      {
        minTempF: -Infinity,
        label: 'Below 15°F',
        prewetLbPerLaneMi: null,
        dryLbPerLaneMi: null,
        brineGalPerLaneMi: null,
        note: 'Straight salt ineffective; use liquid chemical blends or sand at intersections/bridges.',
      },
    ],
  },

  southern_dot: {
    id: 'southern_dot',
    title: 'Southern / Transitional DOT Anti-Icing & Deicing Practice',
    sourceName: 'TxDOT / NCDOT / KYTC / Southern DOT Winter Maintenance & FHWA Guidelines',
    sourceUrl: 'https://www.txdot.gov/',
    brackets: [
      {
        minTempF: 30,
        label: '30°F and above',
        prewetLbPerLaneMi: [150, 200],
        dryLbPerLaneMi: [150, 225],
        brineGalPerLaneMi: [30, 60],
        note: 'Primary strategy: pre-treat bridges and hills with 23% NaCl brine (30–60 gal/lane-mi) 1–3h ahead.',
      },
      {
        minTempF: 20,
        label: '20°F to 30°F',
        prewetLbPerLaneMi: [200, 275],
        dryLbPerLaneMi: [225, 300],
        brineGalPerLaneMi: [30, 60],
        note: 'Transition from brine to pre-wetted rock salt if snow or freezing rain accumulates.',
      },
      {
        minTempF: 15,
        label: '15°F to 20°F',
        prewetLbPerLaneMi: [250, 350],
        dryLbPerLaneMi: [300, 350],
        brineGalPerLaneMi: null,
        note: 'Use CaCl2 or agricultural "super-brine" blends and prioritize bridges, ramps, and steep grades.',
      },
      {
        minTempF: -Infinity,
        label: 'Below 15°F',
        prewetLbPerLaneMi: null,
        dryLbPerLaneMi: null,
        brineGalPerLaneMi: null,
        note: 'Straight rock salt ineffective; apply CaCl2/blended liquids and sand for traction on bridges and hills.',
      },
    ],
  },

  // Published Transportation Association of Canada (TAC) Salt Management Guide
  // & Ontario MTO framework (50-80, 60-125, 80-140 kg/lane-km converted at
  // 1 kg/lane-km ≈ 3.548 lb/lane-mi; pre-wetting cuts rates ~10-20%).
  tac_canada: {
    id: 'tac_canada',
    title: 'TAC Salt Management Guide / Environment Canada Code of Practice',
    sourceName: 'Transportation Association of Canada (TAC) Salt Management Guide & MTO Framework',
    sourceUrl: 'https://www.tac-atc.ca/',
    brackets: [
      {
        minTempF: 23,
        label: '23°F to 32°F (-5°C to 0°C)',
        prewetLbPerLaneMi: [175, 280],
        dryLbPerLaneMi: [210, 320],
        brineGalPerLaneMi: [25, 50],
        note: 'TAC/MTO mild bracket (~50–80 kg/lane-km); plow first and prefer pre-wetting or direct brine.',
      },
      {
        minTempF: 14,
        label: '14°F to 23°F (-10°C to -5°C)',
        prewetLbPerLaneMi: [210, 350],
        dryLbPerLaneMi: [250, 420],
        brineGalPerLaneMi: [35, 60],
        note: 'TAC/MTO moderate bracket (~60–125 kg/lane-km); use upper end for heavy snow or freezing rain.',
      },
      {
        minTempF: 0,
        label: '0°F to 14°F (-18°C to -10°C)',
        prewetLbPerLaneMi: [280, 440],
        dryLbPerLaneMi: null,
        brineGalPerLaneMi: null,
        note: 'TAC/MTO cold bracket (~80–140 kg/lane-km); straight dry salt bounces—use pre-wetted blends or sand.',
      },
      {
        minTempF: -Infinity,
        label: 'Below 0°F (below -18°C)',
        prewetLbPerLaneMi: null,
        dryLbPerLaneMi: null,
        brineGalPerLaneMi: null,
        note: 'Straight NaCl ineffective below -18°C; plow mechanically and apply low-temp chloride blends or traction sand.',
      },
    ],
  },
} satisfies Record<string, RateProfile>;

export type RateProfileId = keyof typeof RATE_PROFILES;

function clearRoadsState(
  code: string,
  name: string,
  agency: string,
  overrides: Partial<Omit<StateProcedure, 'code' | 'name' | 'agency'>> = {}
): StateProcedure {
  return {
    code,
    name,
    agency,
    profileId: 'clear_roads',
    brinePolicy: '23% NaCl brine anti-icing (20–60 gal/lane-mi) before storm',
    coldPolicy: 'Below 15°F: pre-wet with CaCl2/MgCl2 blends or switch to abrasives',
    priorityPolicy: 'Plow first; treat high-speed corridors, bridges, and steep grades first',
    sourceName: RATE_PROFILES.clear_roads.sourceName,
    sourceUrl: RATE_PROFILES.clear_roads.sourceUrl,
    ...overrides,
  };
}

function southernState(
  code: string,
  name: string,
  agency: string,
  overrides: Partial<Omit<StateProcedure, 'code' | 'name' | 'agency'>> = {}
): StateProcedure {
  return {
    code,
    name,
    agency,
    profileId: 'southern_dot',
    brinePolicy: '23% NaCl brine anti-icing (30–60 gal/lane-mi) 1–3h ahead of storm',
    coldPolicy: 'Below 15°F: CaCl2/super-brine blends + sand for traction on bridges and hills',
    priorityPolicy: 'Prioritize bridges, overpasses, ramps, steep grades, and interstates',
    sourceName: RATE_PROFILES.southern_dot.sourceName,
    sourceUrl: RATE_PROFILES.southern_dot.sourceUrl,
    ...overrides,
  };
}

function canadianProvince(
  code: string,
  name: string,
  agency: string,
  overrides: Partial<Omit<StateProcedure, 'code' | 'name' | 'agency'>> = {}
): StateProcedure {
  return {
    code,
    name: `${name} (Canada)`,
    agency,
    profileId: 'tac_canada',
    brinePolicy: 'TAC/Environment Canada Code of Practice: direct brine anti-icing & pre-wetted salt',
    coldPolicy: 'Below -10°C (14°F): pre-wet with CaCl2/MgCl2 blends; below -18°C (0°F): sand/abrasives only',
    priorityPolicy: 'Plow first; prioritize provincial highways, expressways, bridges, and steep grades',
    sourceName: RATE_PROFILES.tac_canada.sourceName,
    sourceUrl: RATE_PROFILES.tac_canada.sourceUrl,
    ...overrides,
  };
}

/**
 * State-by-state DOT & Canadian provincial/territorial winter procedures
 * (50 US states + DC + 13 Canadian provinces/territories).
 */
export const STATE_PROCEDURES: Record<string, StateProcedure> = {
  // --- Canada (13 provinces & territories) ---
  AB: canadianProvince('AB', 'Alberta', 'Alberta Transportation', {
    brinePolicy: 'Direct liquid anti-icing (MgCl2/salt brine) & pre-wetted salt on major corridors',
    coldPolicy: 'Sub-zero Prairie cold: sand/abrasives & plow-only snowpack below -15°C',
    sourceUrl: 'https://www.alberta.ca/winter-road-maintenance',
  }),
  BC: canadianProvince('BC', 'British Columbia', 'BC MoTI', {
    brinePolicy: 'Corrosion-inhibited liquid anti-icing on coastal & mountain highways (Sea-to-Sky, Coquihalla)',
    coldPolicy: 'High-elevation mountain passes: winter abrasives/sand & chain-up controls in extreme cold',
    sourceUrl: 'https://www2.gov.bc.ca/gov/content/transportation/driving-and-cycling/traveller-information/seasonal/winter-driving',
  }),
  MB: canadianProvince('MB', 'Manitoba', 'Manitoba Transportation', {
    coldPolicy: 'Severe Prairie cold: heavy focus on plowing and sand/abrasive traction below -15°C',
    sourceUrl: 'https://www.gov.mb.ca/mti/',
  }),
  NB: canadianProvince('NB', 'New Brunswick', 'NB DTI', {
    sourceUrl: 'https://www2.gnb.ca/content/gnb/en/departments/dti.html',
  }),
  NL: canadianProvince('NL', 'Newfoundland & Labrador', 'NL TI', {
    coldPolicy: 'Coastal freeze-thaw & wind: frequent salt/sand mixes and mechanical plowing',
    sourceUrl: 'https://www.gov.nl.ca/ti/',
  }),
  NS: canadianProvince('NS', 'Nova Scotia', 'NS Public Works', {
    brinePolicy: 'Pre-wetted rock salt & salt brine anti-icing across 100-series highways',
    sourceUrl: 'https://novascotia.ca/tran/winter/',
  }),
  NT: canadianProvince('NT', 'Northwest Territories', 'GNWT Infrastructure', {
    brinePolicy: 'Targeted traction sand and mechanical plowing; minimal straight salt in Arctic cold',
    coldPolicy: 'Straight rock salt ineffective most of winter; snowpack maintenance & abrasives',
    sourceUrl: 'https://www.inf.gov.nt.ca/',
  }),
  NU: canadianProvince('NU', 'Nunavut', 'Nunavut EDT', {
    brinePolicy: 'Mechanical plowing and traction sand on gravel/paved community roads',
    coldPolicy: 'Extreme Arctic cold: abrasives only; rock salt ineffective',
    sourceUrl: 'https://www.gov.nu.ca/',
  }),
  ON: canadianProvince('ON', 'Ontario', 'Ontario MTO', {
    brinePolicy: 'MTO/TAC matrix: pre-wet salt (50–140 kg/lane-km) & brine anti-icing on 400-series/bridges',
    sourceUrl: 'https://www.ontario.ca/page/how-we-keep-ontarios-highways-safe-winter',
  }),
  PE: canadianProvince('PE', 'Prince Edward Island', 'PEI Transportation', {
    sourceUrl: 'https://www.princeedwardisland.ca/en/topic/winter-road-conditions',
  }),
  QC: canadianProvince('QC', 'Quebec', 'MTQ (Transports Québec)', {
    brinePolicy: 'TAC-aligned pre-wetted salt, brine anti-icing, and watershed salt management zones',
    sourceUrl: 'https://www.transports.gouv.qc.ca/',
  }),
  SK: canadianProvince('SK', 'Saskatchewan', 'Saskatchewan Highways', {
    coldPolicy: 'Prairie cold & blowing snow: mechanical plowing, sand/salt mixes & low-temp blends below -15°C',
    sourceUrl: 'https://www.saskatchewan.ca/residents/transportation',
  }),
  YT: canadianProvince('YT', 'Yukon', 'Yukon Highways', {
    brinePolicy: 'Mechanical plowing & traction sand on Alaska/Klondike Highways; minimal salt',
    coldPolicy: 'Sub-zero Arctic cold: straight NaCl ineffective; sand/abrasives only',
    sourceUrl: 'https://yukon.ca/en/driving-and-transportation',
  }),

  // --- United States (50 states + DC) ---
  AK: clearRoadsState('AK', 'Alaska', 'AKDOT&PF', {
    brinePolicy: 'NaCl/MgCl2 brine anti-icing & pre-wetted salt on Southcentral/Southeast highways above 0–15°F',
    coldPolicy: 'Sub-zero Interior/Northern routes: mechanical snow-pack maintenance, low-temp MgCl2 blends & traction sand',
    priorityPolicy: 'Prioritize Glenn/Seward/Parks corridors, airport approaches, bridges, and steep coastal grades',
    sourceUrl: 'https://dot.alaska.gov/',
  }),
  AL: southernState('AL', 'Alabama', 'ALDOT', {
    brinePolicy: 'Salt brine anti-icing ahead of freezing rain/black ice; targeted spot treatment',
  }),
  AR: southernState('AR', 'Arkansas', 'ARDOT', {
    coldPolicy: 'Agricultural/beet-juice super-brine blends and CaCl2 below 15°F; sand on steep grades',
  }),
  AZ: clearRoadsState('AZ', 'Arizona', 'ADOT', {
    brinePolicy: 'Liquid MgCl2/salt brine anti-icing on high-elevation I-40 / I-17 mountain corridors',
    coldPolicy: 'Below 15°F: MgCl2 liquid blends and volcanic cinders/sand for traction',
  }),
  CA: clearRoadsState('CA', 'California', 'Caltrans', {
    brinePolicy: 'Pre-treated salt & liquid brine in Sierra/Tahoe under strict watershed limits',
    coldPolicy: 'Low-fines traction sand and liquid anti-icers in high-alpine passes below 15°F',
  }),
  CO: clearRoadsState('CO', 'Colorado', 'CDOT', {
    brinePolicy: 'Heavy reliance on liquid MgCl2 & cold-modified blends for high-altitude anti-icing',
    coldPolicy: '65–400+ lb/lane-mi solid guidelines via MDSS; MgCl2 blends & traction sand in sub-freezing passes',
  }),
  CT: clearRoadsState('CT', 'Connecticut', 'CTDOT', {
    brinePolicy: '23% NaCl brine pre-treatment and pre-wetted rock salt across state highways',
  }),
  DC: southernState('DC', 'District of Columbia', 'DDOT', {
    brinePolicy: '23% salt brine pre-treatment before storms; beet-juice blends in colder snaps',
  }),
  DE: clearRoadsState('DE', 'Delaware', 'DelDOT'),
  FL: southernState('FL', 'Florida', 'FDOT', {
    brinePolicy: 'Panhandle/North FL bridge & overpass pre-treatment with brine/sand during rare freezes',
    priorityPolicy: 'Focus almost exclusively on bridges, overpasses, and elevated ramps',
  }),
  GA: southernState('GA', 'Georgia', 'GDOT', {
    brinePolicy: 'Salt brine anti-icing (30–60 gal/lane-mi) on interstates, bridges, and Metro Atlanta corridors',
  }),
  HI: southernState('HI', 'Hawaii', 'HDOT', {
    brinePolicy: 'High-elevation mountain corridors only (Mauna Kea Access Rd, Saddle Rd, Haleakalā) during rare frosts',
    coldPolicy: 'Spot treatment with volcanic cinder abrasives, chloride blends, or temporary summit closures',
    priorityPolicy: 'Monitor high-altitude passes above 6,000 ft during cold upper-level winter troughs',
    sourceUrl: 'https://hidot.hawaii.gov/',
  }),
  IA: clearRoadsState('IA', 'Iowa', 'Iowa DOT', {
    brinePolicy: '~50 gal/lane-mi salt brine (~110 lb salt eq.) anti-icing + pre-wetted solid salt',
  }),
  ID: clearRoadsState('ID', 'Idaho', 'ITD', {
    brinePolicy: 'Liquid anti-icers and pre-wetted salt in mountain passes; MDSS route guidance',
  }),
  IL: clearRoadsState('IL', 'Illinois', 'IDOT', {
    brinePolicy: '100–300 lb/lane-mi standard range; pre-wetting/liquid blends below 15°F',
  }),
  IN: clearRoadsState('IN', 'Indiana', 'INDOT', {
    brinePolicy: '150–250 lb/lane-mi baseline solid salt + pre-storm brine anti-icing',
  }),
  KS: clearRoadsState('KS', 'Kansas', 'KDOT'),
  KY: clearRoadsState('KY', 'Kentucky', 'KYTC', {
    brinePolicy: 'Calibrated 45 gal/lane-mi salt brine anti-icing + pre-wetted rock salt',
  }),
  LA: southernState('LA', 'Louisiana', 'LADOTD', {
    priorityPolicy: 'Elevated bridges, causeways, and overpasses treated first with brine/aggregate',
  }),
  MA: clearRoadsState('MA', 'Massachusetts', 'MassDOT', {
    brinePolicy: '~240 lb/lane-mi standard RWIS-guided baseline; liquid brine pre-treatment',
  }),
  MD: clearRoadsState('MD', 'Maryland', 'MDOT SHA', {
    brinePolicy: 'Statewide Salt Management Plan: pre-wetting & brine keep primary routes ~150–250 lb/lane-mi',
  }),
  ME: clearRoadsState('ME', 'Maine', 'MaineDOT', {
    highPriorityBonusLb: 50,
    brinePolicy: '23% liquid brine pre-treatment; +50 lb/lane-mi on Priority 1 corridors',
    priorityPolicy: 'Priority 1 corridors receive +50 lb/lane-mi during active storms',
  }),
  MI: clearRoadsState('MI', 'Michigan', 'MDOT', {
    brinePolicy: 'Ground-speed spreaders + pre-wetted salt; brine pre-treatment on trunklines',
  }),
  MN: {
    code: 'MN',
    name: 'Minnesota',
    agency: 'MnDOT',
    profileId: 'mn_dot',
    brinePolicy: '20–40 gal/lane-mi salt brine anti-icing + pre-wetted rock salt (100–350 lb/lane-mi)',
    coldPolicy: 'Below 5°F: straight salt ineffective; switch to chemical blends or sand',
    priorityPolicy: 'Plow first; treat super-commuter corridors, bridges, and curves first',
    sourceName: RATE_PROFILES.mn_dot.sourceName,
    sourceUrl: RATE_PROFILES.mn_dot.sourceUrl,
  },
  MO: clearRoadsState('MO', 'Missouri', 'MoDOT', {
    brinePolicy: 'Salt brine pre-treatment + ~200 lb/lane-mi solid salt baseline in light snow',
  }),
  MS: southernState('MS', 'Mississippi', 'MDOT', {
    priorityPolicy: 'Bridges, overpasses, and north-MS hills treated first with brine/sand',
  }),
  MT: clearRoadsState('MT', 'Montana', 'MDT', {
    brinePolicy: 'Liquid MgCl2/brine anti-icing and pre-wetted salt on mountain passes',
    coldPolicy: 'Below 15°F: MgCl2 blends and traction sand in extreme cold/blowing snow',
  }),
  NC: southernState('NC', 'North Carolina', 'NCDOT', {
    brinePolicy: '~40 gal/lane-mi of 23% salt brine applied ahead of storms',
    priorityPolicy: 'Interstates, primary routes, bridges, and mountain grades treated first',
  }),
  ND: clearRoadsState('ND', 'North Dakota', 'NDDOT', {
    coldPolicy: 'Below 15°F: heavy focus on mechanical plowing, chemical blends, and sand in high wind',
  }),
  NE: clearRoadsState('NE', 'Nebraska', 'NDOT'),
  NH: {
    code: 'NH',
    name: 'New Hampshire',
    agency: 'NHDOT',
    profileId: 'nh_dot',
    brinePolicy: 'Pre-wet salt & brine anti-icing (~150–300 lb/lane-mi); 300+ lb/lane-mi in freezing rain',
    coldPolicy: 'Below 15°F: switch to pre-wetted chemical blends or sand/salt abrasives',
    priorityPolicy: 'Plow first; treat high-volume corridors, bridges, and mountain grades first',
    sourceName: RATE_PROFILES.nh_dot.sourceName,
    sourceUrl: RATE_PROFILES.nh_dot.sourceUrl,
  },
  NJ: clearRoadsState('NJ', 'New Jersey', 'NJDOT', {
    brinePolicy: 'FHWA-aligned solid/pre-wet salt matrices (up to 300–500 lb/lane-mi in severe storms)',
  }),
  NM: southernState('NM', 'New Mexico', 'NMDOT', {
    brinePolicy: 'Liquid anti-icing on I-25/I-40 passes + pre-wetted salt/cinders in mountain districts',
  }),
  NV: clearRoadsState('NV', 'Nevada', 'NDOT', {
    brinePolicy: 'Brine/MgCl2 anti-icing on Sierra/I-80 passes + traction sand in high alpine zones',
  }),
  NY: {
    code: 'NY',
    name: 'New York',
    agency: 'NYSDOT',
    profileId: 'ny_dot',
    brinePolicy: 'Direct liquid brine (30–50 gal/lane-mi) + pre-wet salt (172 lb/lane-mi statewide avg target)',
    coldPolicy: '0–15°F: pre-wet with MgCl2/CaCl2 blends (300–400 lb/lane-mi); abrasives below 0°F',
    priorityPolicy: 'Calibrated ground-speed spreaders; treat bridges, steep grades & primary routes first',
    sourceName: RATE_PROFILES.ny_dot.sourceName,
    sourceUrl: RATE_PROFILES.ny_dot.sourceUrl,
  },
  OH: clearRoadsState('OH', 'Ohio', 'ODOT', {
    brinePolicy: 'Direct liquid salt brine anti-icing + 150–350 lb/lane-mi solid salt',
  }),
  OK: clearRoadsState('OK', 'Oklahoma', 'ODOT', {
    brinePolicy: 'Salt brine anti-icing ahead of sleet/freezing rain + solid salt/sand mix on bridges',
  }),
  OR: clearRoadsState('OR', 'Oregon', 'ODOT', {
    brinePolicy: '25–40 gal/lane-mi MgCl2/brine DLA + 150–250 lb/lane-mi rock salt in cold zones',
  }),
  PA: {
    code: 'PA',
    name: 'Pennsylvania',
    agency: 'PennDOT',
    profileId: 'penn_dot',
    brinePolicy: 'Publication 23 Ch. 4: 125–325 lb/lane-mi straight salt; up to 375 on heavy re-application',
    coldPolicy: 'Below 15°F or lower-priority rural routes: 200–270 lb/lane-mi anti-skid/salt mixes',
    priorityPolicy: 'Plow first; prioritize interstates, hills, curves, bridges, and intersections',
    sourceName: RATE_PROFILES.penn_dot.sourceName,
    sourceUrl: RATE_PROFILES.penn_dot.sourceUrl,
  },
  RI: clearRoadsState('RI', 'Rhode Island', 'RIDOT'),
  SC: southernState('SC', 'South Carolina', 'SCDOT', {
    brinePolicy: 'Salt brine anti-icing on bridges/overpasses + CaCl2/sand during freezing rain',
  }),
  SD: clearRoadsState('SD', 'South Dakota', 'SDDOT'),
  TN: southernState('TN', 'Tennessee', 'TDOT', {
    brinePolicy: '23% salt brine pre-treatment; beet-juice/CaCl2 blends in colder mountain & freezing-rain events',
  }),
  TX: southernState('TX', 'Texas', 'TxDOT', {
    brinePolicy: '30–60 gal/lane-mi of 23.3% salt brine on bridges, flyovers, and elevated highways',
    sourceUrl: 'https://www.txdot.gov/',
  }),
  UT: clearRoadsState('UT', 'Utah', 'UDOT', {
    brinePolicy: 'Proactive salt brine anti-icing & ground-speed pre-wetted salt tailored to canyon microclimates',
  }),
  VA: clearRoadsState('VA', 'Virginia', 'VDOT', {
    brinePolicy: 'Brine pre-treatment + 100–400 lb/lane-mi solid salt scaled to storm severity',
  }),
  VT: {
    code: 'VT',
    name: 'Vermont',
    agency: 'VTrans',
    profileId: 'vt_trans',
    brinePolicy: '100–400 lb/lane-mi pre-wetted salt/brine; >400 lb/lane-mi requires VTrans reporting',
    coldPolicy: 'Below 15°F: switch to chemical blends or traction abrasives',
    priorityPolicy: 'Plow first; treat primary corridors, bridges, and mountain grades first',
    sourceName: RATE_PROFILES.vt_trans.sourceName,
    sourceUrl: RATE_PROFILES.vt_trans.sourceUrl,
  },
  WA: clearRoadsState('WA', 'Washington', 'WSDOT', {
    brinePolicy: '125–300 lb/lane-mi corrosion-inhibited pre-wetted salt + liquid anti-icers',
  }),
  WI: {
    code: 'WI',
    name: 'Wisconsin',
    agency: 'WisDOT',
    profileId: 'wi_dot',
    brinePolicy: 'Routine single-pass cap 300 lb/lane-mi; pre-wetting & brine anti-icing preferred',
    coldPolicy: 'Below 15°F: use liquid blends or sand at intersections, hills, and bridges',
    priorityPolicy: 'Plow first; ground-speed controllers minimize bounce/scatter',
    sourceName: RATE_PROFILES.wi_dot.sourceName,
    sourceUrl: RATE_PROFILES.wi_dot.sourceUrl,
  },
  WV: clearRoadsState('WV', 'West Virginia', 'WVDOT', {
    priorityPolicy: 'Mountain grades, bridges, curves, and interstate corridors treated first',
  }),
  WY: clearRoadsState('WY', 'Wyoming', 'WYDOT', {
    brinePolicy: 'Targeted brine/pre-wet salt where wind permits; snow fences & mechanical plowing on I-80',
    coldPolicy: 'Below 15°F or high wind: mechanical plowing + traction sand to avoid dry-salt blow-off',
  }),
};

export const ALL_STATES: StateProcedure[] = Object.values(STATE_PROCEDURES).sort((a, b) =>
  a.name.localeCompare(b.name)
);

export function getStateProcedure(stateCode: string | null | undefined): StateProcedure {
  if (stateCode && STATE_PROCEDURES[stateCode]) return STATE_PROCEDURES[stateCode];
  return STATE_PROCEDURES.NY; // fallback if outside state polygon edge
}

export interface SaltRecommendation {
  /** Suggested salt rate in lb per lane-mile (0 when no treatment needed or straight NaCl ineffective). */
  lbPerLaneMile: number;
  kgPerLaneKm: number;
  /** Published bracket range [min, max] in lb/lane-mile, or null if straight NaCl is not recommended. */
  rangeLbPerLaneMile: [number, number] | null;
  bracketLabel: string;
  /** 'treat' = apply solid salt; 'none' = low risk / no salt needed; 'blend_only' = too cold for straight NaCl. */
  status: 'treat' | 'none' | 'blend_only';
  note: string;
  brineReferenceGalPerLaneMi: [number, number] | null;
}

/**
 * Look up the suggested salt application rate (lb/lane-mi and kg/lane-km)
 * from a state DOT's published rate table.
 */
export function calculateSaltRate(
  procedure: StateProcedure,
  tempF: number,
  level: RiskLevel,
  options: {
    method: SaltMethod;
    freezingRain: boolean;
    isPriorityRoute: boolean;
    isBridgeOrSteep: boolean;
  }
): SaltRecommendation {
  const profile = RATE_PROFILES[procedure.profileId];
  const bracket =
    profile.brackets.find((b) => tempF >= b.minTempF) ??
    profile.brackets[profile.brackets.length - 1];

  const range = options.method === 'prewet' ? bracket.prewetLbPerLaneMi : bracket.dryLbPerLaneMi;

  if (level === 'low') {
    return {
      lbPerLaneMile: 0,
      kgPerLaneKm: 0,
      rangeLbPerLaneMile: range,
      bracketLabel: bracket.label,
      status: 'none',
      note: 'Low ice risk: monitor conditions; no salting needed.',
      brineReferenceGalPerLaneMi: bracket.brineGalPerLaneMi,
    };
  }

  if (!range) {
    return {
      lbPerLaneMile: 0,
      kgPerLaneKm: 0,
      rangeLbPerLaneMile: null,
      bracketLabel: bracket.label,
      status: 'blend_only',
      note: bracket.note,
      brineReferenceGalPerLaneMi: bracket.brineGalPerLaneMi,
    };
  }

  // Pick within the published range:
  // - High risk, freezing rain, or bridge/steep grade -> upper end of range
  // - Medium risk -> lower/mid end of range
  const [low, high] = range;
  let rate =
    level === 'high' || options.freezingRain || options.isBridgeOrSteep
      ? high
      : Math.round((low + high) / 2);

  if (options.isPriorityRoute && procedure.highPriorityBonusLb) {
    rate += procedure.highPriorityBonusLb;
  }

  return {
    lbPerLaneMile: rate,
    kgPerLaneKm: Math.round(rate * LB_PER_MILE_TO_KG_PER_KM),
    rangeLbPerLaneMile: range,
    bracketLabel: bracket.label,
    status: 'treat',
    note: bracket.note,
    brineReferenceGalPerLaneMi: bracket.brineGalPerLaneMi,
  };
}
