import type { PedalTypeId } from '../../domain/pedalboard';

export type FootswitchStyle = 'boss-tread' | 'metal-stomp' | 'ibanez-square' | 'amp-power';

export interface StompboxVisualSpec {
  readonly bodyBg: string;
  readonly bodyHighlight: string;
  readonly inkColor: string;
  readonly subInkColor: string;
  readonly brand: string;
  readonly title: string;
  readonly modelCode: string;
  readonly footswitchStyle: FootswitchStyle;
  readonly knobCapStyle?: 'silver' | 'oxblood' | 'black-pointer';
  readonly faceStyle?: 'knobs' | 'eq' | 'amp' | 'cab';
}

export const STOMPBOX_VISUALS: Readonly<Record<PedalTypeId, StompboxVisualSpec>> = {
  comp: {
    bodyBg: '#b91c1c',
    bodyHighlight: '#dc2626',
    inkColor: '#ffffff',
    subInkColor: 'rgba(255,255,255,0.78)',
    brand: 'MXR',
    title: 'Dyna Comp',
    modelCode: 'M102',
    footswitchStyle: 'metal-stomp',
    knobCapStyle: 'black-pointer',
    faceStyle: 'knobs',
  },
  ts808: {
    bodyBg: '#168042',
    bodyHighlight: '#22a156',
    inkColor: '#f7fee7',
    subInkColor: 'rgba(247,254,231,0.78)',
    brand: 'IBANEZ',
    title: 'Tube Screamer',
    modelCode: 'TS808',
    footswitchStyle: 'ibanez-square',
    knobCapStyle: 'black-pointer',
    faceStyle: 'knobs',
  },
  klon: {
    bodyBg: '#caa043',
    bodyHighlight: '#e2bd64',
    inkColor: '#1f1608',
    subInkColor: 'rgba(31,22,8,0.74)',
    brand: 'KLON',
    title: 'Centaur',
    modelCode: 'OVERDRIVE',
    footswitchStyle: 'metal-stomp',
    knobCapStyle: 'oxblood',
    faceStyle: 'knobs',
  },
  'blues-driver': {
    bodyBg: '#1a56cc',
    bodyHighlight: '#2c6ef0',
    inkColor: '#ffffff',
    subInkColor: 'rgba(255,255,255,0.8)',
    brand: 'COMPACT',
    title: 'Blues Driver',
    modelCode: 'BD-2',
    footswitchStyle: 'boss-tread',
    knobCapStyle: 'silver',
    faceStyle: 'knobs',
  },
  ds1: {
    bodyBg: '#ea5d14',
    bodyHighlight: '#f97316',
    inkColor: '#18181b',
    subInkColor: 'rgba(24,24,27,0.74)',
    brand: 'COMPACT',
    title: 'Distortion',
    modelCode: 'DS-1',
    footswitchStyle: 'boss-tread',
    knobCapStyle: 'silver',
    faceStyle: 'knobs',
  },
  rat: {
    bodyBg: '#232329',
    bodyHighlight: '#32323b',
    inkColor: '#f4f4f5',
    subInkColor: 'rgba(244,244,245,0.72)',
    brand: 'PROCO',
    title: 'RAT',
    modelCode: 'RAT-2',
    footswitchStyle: 'metal-stomp',
    knobCapStyle: 'black-pointer',
    faceStyle: 'knobs',
  },
  fuzz: {
    bodyBg: '#c8ccd4',
    bodyHighlight: '#e2e5ec',
    inkColor: '#18181b',
    subInkColor: '#b91c1c',
    brand: 'EHX',
    title: 'Big Muff Pi',
    modelCode: 'FUZZ',
    footswitchStyle: 'metal-stomp',
    knobCapStyle: 'black-pointer',
    faceStyle: 'knobs',
  },
  'metal-dist': {
    bodyBg: '#1c1824',
    bodyHighlight: '#2c2238',
    inkColor: '#f4f4f5',
    subInkColor: '#fb923c',
    brand: 'HIGH-GAIN',
    title: 'Heavy Metal',
    modelCode: 'MT-2',
    footswitchStyle: 'boss-tread',
    knobCapStyle: 'silver',
    faceStyle: 'knobs',
  },
  eq7: {
    bodyBg: '#e5dfd0',
    bodyHighlight: '#f1ece0',
    inkColor: '#1c1917',
    subInkColor: 'rgba(28,25,23,0.68)',
    brand: 'GRAPHIC',
    title: 'Equalizer',
    modelCode: 'GE-7',
    footswitchStyle: 'boss-tread',
    faceStyle: 'eq',
  },
  phaser: {
    bodyBg: '#d9531e',
    bodyHighlight: '#ee6a32',
    inkColor: '#18181b',
    subInkColor: 'rgba(24,24,27,0.72)',
    brand: 'MXR',
    title: 'Phase 90',
    modelCode: 'M101',
    footswitchStyle: 'metal-stomp',
    knobCapStyle: 'black-pointer',
    faceStyle: 'knobs',
  },
  chorus: {
    bodyBg: '#6fc3eb',
    bodyHighlight: '#8ad4f5',
    inkColor: '#0f172a',
    subInkColor: 'rgba(15,23,42,0.7)',
    brand: 'ANALOG',
    title: 'Chorus',
    modelCode: 'CE-2',
    footswitchStyle: 'boss-tread',
    knobCapStyle: 'silver',
    faceStyle: 'knobs',
  },
  tremolo: {
    bodyBg: '#1b7a69',
    bodyHighlight: '#249480',
    inkColor: '#ecfdf5',
    subInkColor: 'rgba(236,253,245,0.78)',
    brand: 'OPTICAL',
    title: 'Tremolo',
    modelCode: 'TR-2',
    footswitchStyle: 'boss-tread',
    knobCapStyle: 'silver',
    faceStyle: 'knobs',
  },
  delay: {
    bodyBg: '#eef1f5',
    bodyHighlight: '#ffffff',
    inkColor: '#1d4ed8',
    subInkColor: 'rgba(29,78,216,0.74)',
    brand: 'BBD / DIGI',
    title: 'Analog Delay',
    modelCode: 'DD-5',
    footswitchStyle: 'boss-tread',
    knobCapStyle: 'silver',
    faceStyle: 'knobs',
  },
  reverb: {
    bodyBg: '#7a4b38',
    bodyHighlight: '#915b46',
    inkColor: '#fef3c7',
    subInkColor: 'rgba(254,243,199,0.76)',
    brand: 'SPRING',
    title: 'Reverb',
    modelCode: 'FRV-1',
    footswitchStyle: 'boss-tread',
    knobCapStyle: 'silver',
    faceStyle: 'knobs',
  },
};

/** Returns an amp-accurate enclosure theme for whichever real NAM capture is active. */
export function getNamAmpVisual(activeProfileId: string | null): StompboxVisualSpec {
  switch (activeProfileId) {
    case 'nam-jcm800':
      return {
        bodyBg: '#1c1b18',
        bodyHighlight: '#b8943e',
        inkColor: '#f7e6b2',
        subInkColor: '#d4af37',
        brand: 'MARSHALL',
        title: 'JCM800',
        modelCode: 'NAM A2',
        footswitchStyle: 'amp-power',
        faceStyle: 'amp',
      };
    case 'nam-5153':
      return {
        bodyBg: '#16161c',
        bodyHighlight: '#2b2c36',
        inkColor: '#f8fafc',
        subInkColor: '#f87171',
        brand: 'EVH',
        title: '5150 III',
        modelCode: 'NAM A2',
        footswitchStyle: 'amp-power',
        faceStyle: 'amp',
      };
    case 'nam-deluxe':
      return {
        bodyBg: '#17191f',
        bodyHighlight: '#2b303c',
        inkColor: '#e2e8f0',
        subInkColor: '#93c5fd',
        brand: 'FENDER',
        title: 'Deluxe Reverb',
        modelCode: 'NAM A2',
        footswitchStyle: 'amp-power',
        faceStyle: 'amp',
      };
    case 'nam-jc120':
      return {
        bodyBg: '#23262e',
        bodyHighlight: '#3d424f',
        inkColor: '#f1f5f9',
        subInkColor: '#7dd3fc',
        brand: 'ROLAND',
        title: 'JC-120',
        modelCode: 'NAM A2',
        footswitchStyle: 'amp-power',
        faceStyle: 'amp',
      };
    case 'nam-ac10':
      return {
        bodyBg: '#3a2224',
        bodyHighlight: '#593337',
        inkColor: '#fde68a',
        subInkColor: '#fbbf24',
        brand: 'VOX',
        title: 'AC10',
        modelCode: 'NAM A2',
        footswitchStyle: 'amp-power',
        faceStyle: 'amp',
      };
    case 'nam-dumble':
      return {
        bodyBg: '#2a2623',
        bodyHighlight: '#453e37',
        inkColor: '#f5e6cc',
        subInkColor: '#d4a96a',
        brand: 'DUMBLE',
        title: 'Overdrive Spec',
        modelCode: 'NAM A2',
        footswitchStyle: 'amp-power',
        faceStyle: 'amp',
      };
    default:
      return {
        bodyBg: '#1b1d24',
        bodyHighlight: '#272a34',
        inkColor: '#f4f4f5',
        subInkColor: '#93c5fd',
        brand: 'NAM WASM',
        title: 'Custom Amp',
        modelCode: 'NEURAL',
        footswitchStyle: 'amp-power',
        faceStyle: 'amp',
      };
  }
}

export const CAB_IR_VISUAL: StompboxVisualSpec = {
  bodyBg: '#2c2220',
  bodyHighlight: '#3b2e2b',
  inkColor: '#f5e6d3',
  subInkColor: 'rgba(245,230,211,0.72)',
  brand: 'SPEAKER',
  title: 'Cabinet IR',
  modelCode: 'CONVOLVER',
  footswitchStyle: 'amp-power',
  faceStyle: 'cab',
};

/** Maps a parameter value within [min, max] onto a classic stompbox rotary sweep (-135deg to +135deg). */
export function valueToKnobDegrees(value: number, min: number, max: number): number {
  const span = Math.max(0.0001, max - min);
  const ratio = Math.max(0, Math.min(1, (value - min) / span));
  return Math.round(-135 + ratio * 270);
}
