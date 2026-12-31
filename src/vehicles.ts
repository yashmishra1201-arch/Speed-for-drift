export type CarId = 'porsche-911' | 'nissan-gtr-r35' | 'toyota-gr-supra' | 'bmw-m4' | 'lamborghini-huracan'

export type WheelId =
  | 'carrera-s-10'
  | 'forged-5-spoke'
  | 'bbs-mesh'
  | 'aero-carbon'
  | 'center-lock-gold'

export type WheelFinishId = 'default' | 'silver' | 'gunmetal' | 'gloss-black' | 'satin-gold' | 'bronze'
export type SplitterId = 'stock' | 'sport' | 'carbon-gt'
export type SpoilerId = 'stock' | 'ducktail' | 'gt-wing'
export type SkirtsId = 'stock' | 'aero'
export type ExhaustFinishId = 'chrome' | 'titanium' | 'black'
export type TintId = 'light' | 'medium' | 'dark'
export type WeatherId = 'clear' | 'sunset' | 'night' | 'fog' | 'rain'

export interface WheelFinishOption {
  id: WheelFinishId
  name: string
  hex: number
  metalness: number
  roughness: number
}

export const WHEEL_FINISHES: WheelFinishOption[] = [
  { id: 'default', name: 'Factory', hex: 0xcfd4da, metalness: 0.9, roughness: 0.2 },
  { id: 'silver', name: 'Bright Silver', hex: 0xe3e7ec, metalness: 0.94, roughness: 0.16 },
  { id: 'gunmetal', name: 'Gunmetal', hex: 0x4b515a, metalness: 0.88, roughness: 0.24 },
  { id: 'gloss-black', name: 'Gloss Black', hex: 0x171a1f, metalness: 0.72, roughness: 0.18 },
  { id: 'satin-gold', name: 'Satin Gold', hex: 0xb99652, metalness: 0.9, roughness: 0.25 },
  { id: 'bronze', name: 'Motorsport Bronze', hex: 0x7a5c3c, metalness: 0.88, roughness: 0.28 }
]

export const WEATHER_MODES: { id: WeatherId; label: string }[] = [
  { id: 'clear', label: 'Clear' },
  { id: 'sunset', label: 'Sunset' },
  { id: 'night', label: 'Night' },
  { id: 'fog', label: 'Fog' },
  { id: 'rain', label: 'Rain' }
]

export interface PaintOption {
  id: string
  name: string
  hex: number
  metalness: number
  roughness: number
  clearcoat: number
  clearcoatRoughness: number
  caliperHex: number
}

export interface WheelOption {
  id: WheelId
  name: string
  short: string
  finishHex: number
  metalness: number
  roughness: number
  accentHex?: number
}

export interface VehicleHandling {
  powerScale: number
  topSpeedScale: number
  gripScale: number
  rearBias: number // fraction of torque sent to rear axle (0.625 AWD .. 1.0 RWD)
  brakeScale: number
  steerScale: number
  driftFalloff: number
  yawResponse: number
  redline: number
  shiftUp: number
  shiftDown: number
  boostScale: number
  engineOrder: number // acoustic character multiplier for audio worklet
  exhaustTone: number // resonance pitch scale for audio worklet
  exhaustPos: [number, number, number] // twin/single tailpipe center in metres
  exhaustPair?: boolean
}

export interface VehicleSpec {
  id: CarId
  brand: string
  name: string
  generation: string
  badge: string
  tagline: string
  engine: string
  drivetrain: string
  horsepower: string
  torque: string
  zeroToHundred: string
  topSpeed: string
  weight: string
  lengthM: number
  widthM: number
  heightM: number
  wheelbaseM: number
  frontTrackM: number
  rearTrackM: number
  defaultPaintId: string
  defaultWheelId: WheelId
  defaultCaliperHex: number
  accentHex: string
  handling: VehicleHandling
  paints: PaintOption[]
}

export const WHEELS: WheelOption[] = [
  {
    id: 'carrera-s-10',
    name: 'Carrera S 10-Spoke',
    short: '10-Spoke',
    finishHex: 0xd9dde2,
    metalness: 0.92,
    roughness: 0.19,
    accentHex: 0x1d2024
  },
  {
    id: 'forged-5-spoke',
    name: 'Forged 5-Spoke GT',
    short: '5-Spoke',
    finishHex: 0x26292e,
    metalness: 0.85,
    roughness: 0.24,
    accentHex: 0xc8cdd4
  },
  {
    id: 'bbs-mesh',
    name: 'Motorsport Y-Mesh',
    short: 'Y-Mesh',
    finishHex: 0xbac0c8,
    metalness: 0.94,
    roughness: 0.16,
    accentHex: 0x2b2f36
  },
  {
    id: 'aero-carbon',
    name: 'Carbon Aero Blade',
    short: 'Aero',
    finishHex: 0x1e2126,
    metalness: 0.65,
    roughness: 0.34,
    accentHex: 0x454c56
  },
  {
    id: 'center-lock-gold',
    name: 'Center-Lock Satin Gold',
    short: 'Gold CL',
    finishHex: 0xb69553,
    metalness: 0.9,
    roughness: 0.24,
    accentHex: 0x1a1c20
  }
]

const SHARED_PAINTS: PaintOption[] = [
  { id: 'gt-silver', name: 'GT Silver Metallic', hex: 0xbfc6cd, metalness: 0.88, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.06, caliperHex: 0xc91b22 },
  { id: 'guards-red', name: 'Guards Red', hex: 0xc5161f, metalness: 0.28, roughness: 0.26, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0xf4c425 },
  { id: 'shark-blue', name: 'Shark Blue', hex: 0x0b5cab, metalness: 0.42, roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.06, caliperHex: 0xf4c425 },
  { id: 'carrara-white', name: 'Carrara White', hex: 0xeef1f3, metalness: 0.22, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0xc91b22 },
  { id: 'racing-yellow', name: 'Racing Yellow', hex: 0xe5b214, metalness: 0.22, roughness: 0.26, clearcoat: 1, clearcoatRoughness: 0.06, caliperHex: 0x1c1e22 },
  { id: 'aventurine-green', name: 'Aventurine Green', hex: 0x26413b, metalness: 0.72, roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.06, caliperHex: 0xd4a428 },
  { id: 'jet-black', name: 'Jet Black Metallic', hex: 0x14171c, metalness: 0.78, roughness: 0.21, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0xc91b22 }
]

export const VEHICLES: VehicleSpec[] = [
  {
    id: 'porsche-911',
    brand: 'Porsche',
    name: '911 GT3 RS',
    generation: '992 Weissach',
    badge: 'WEISSACH PACKAGE',
    tagline: 'Track-bred naturally aspirated aero icon built for Fuji.',
    engine: '4.0L NA Flat-6 (9,000 RPM)',
    drivetrain: 'RWD · 7-Speed PDK',
    horsepower: '518 HP',
    torque: '465 Nm',
    zeroToHundred: '3.0 s',
    topSpeed: '296 km/h',
    weight: '1,450 kg',
    lengthM: 4.52,
    widthM: 1.85,
    heightM: 1.30,
    wheelbaseM: 2.45,
    frontTrackM: 1.62,
    rearTrackM: 1.68,
    defaultPaintId: 'gt-silver',
    defaultWheelId: 'bbs-mesh',
    defaultCaliperHex: 0xc91b22,
    accentHex: '#e1262d',
    handling: {
      powerScale: 1.04,
      topSpeedScale: 1.06,
      gripScale: 1.03,
      rearBias: 0.9,
      brakeScale: 1.08,
      steerScale: 1.07,
      driftFalloff: 0.14,
      yawResponse: 1.0,
      redline: 7500,
      shiftUp: 7250,
      shiftDown: 3500,
      boostScale: 0.95,
      engineOrder: 1.0,
      exhaustTone: 1.18,
      exhaustPos: [0, 0.28, 2.24],
      exhaustPair: true
    },
    paints: [
      { id: 'gt-silver', name: 'GT Silver Metallic', hex: 0xc2c8cf, metalness: 0.88, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0xd11820 },
      { id: 'guards-red', name: 'Guards Red', hex: 0xc8161d, metalness: 0.25, roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0xf4c425 },
      { id: 'gentian-blue', name: 'Gentian Blue Metallic', hex: 0x163268, metalness: 0.82, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0xd11820 },
      { id: 'chalk', name: 'Chalk Grey', hex: 0xc8c7c1, metalness: 0.15, roughness: 0.26, clearcoat: 1, clearcoatRoughness: 0.06, caliperHex: 0xd11820 },
      { id: 'racing-yellow', name: 'Racing Yellow', hex: 0xe6b412, metalness: 0.2, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0x1e2024 },
      { id: 'aventurine-green', name: 'Aventurine Green', hex: 0x2a453f, metalness: 0.72, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.06, caliperHex: 0xe6b412 },
      { id: 'jet-black', name: 'Jet Black Metallic', hex: 0x111419, metalness: 0.8, roughness: 0.19, clearcoat: 1, clearcoatRoughness: 0.04, caliperHex: 0xd11820 }
    ]
  },
  {
    id: 'nissan-gtr-r35',
    brand: 'Nissan',
    name: 'GT-R GT1',
    generation: 'JRM #22',
    badge: 'GT1 RACE SPEC',
    tagline: 'Relentless twin-turbo launch and all-weather traction.',
    engine: '3.8L Twin-Turbo V6 (VR38)',
    drivetrain: 'AWD · 6-Speed Dual-Clutch',
    horsepower: '565 HP',
    torque: '633 Nm',
    zeroToHundred: '2.9 s',
    topSpeed: '315 km/h',
    weight: '1,752 kg',
    lengthM: 4.71,
    widthM: 1.90,
    heightM: 1.37,
    wheelbaseM: 2.78,
    frontTrackM: 1.59,
    rearTrackM: 1.60,
    defaultPaintId: 'bayside-blue',
    defaultWheelId: 'forged-5-spoke',
    defaultCaliperHex: 0xe2921e,
    accentHex: '#2580f4',
    handling: {
      powerScale: 1.08,
      topSpeedScale: 1.08,
      gripScale: 1.06,
      rearBias: 0.625,
      brakeScale: 1.04,
      steerScale: 0.96,
      driftFalloff: 0.12,
      yawResponse: 0.93,
      redline: 7100,
      shiftUp: 6850,
      shiftDown: 3300,
      boostScale: 1.15,
      engineOrder: 0.92,
      exhaustTone: 0.84,
      exhaustPos: [0, 0.27, 2.34],
      exhaustPair: true
    },
    paints: [
      { id: 'bayside-blue', name: 'Bayside Blue', hex: 0x0b4fc9, metalness: 0.82, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0xe6951d },
      { id: 'pearl-white', name: 'Pearl White', hex: 0xeceff2, metalness: 0.28, roughness: 0.23, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0xc91b22 },
      { id: 'gun-metallic', name: 'Gun Metallic', hex: 0x3b4048, metalness: 0.86, roughness: 0.21, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0xe6951d },
      { id: 'millennium-jade', name: 'Millennium Jade', hex: 0x5c6958, metalness: 0.78, roughness: 0.23, clearcoat: 1, clearcoatRoughness: 0.06, caliperHex: 0xd1a232 },
      { id: 'vibrant-red', name: 'Solid Red', hex: 0xb91b22, metalness: 0.22, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.06, caliperHex: 0x1e2024 },
      { id: 'midnight-purple', name: 'Midnight Purple', hex: 0x2d1a47, metalness: 0.88, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0xe6951d },
      { id: 'super-black', name: 'Super Black', hex: 0x121417, metalness: 0.72, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0xc91b22 }
    ]
  },
  {
    id: 'toyota-gr-supra',
    brand: 'Ford',
    name: 'GT40 Mk. I',
    generation: '1966 Le Mans',
    badge: 'LE MANS LEGEND',
    tagline: 'Iconic 40-inch silhouette built to conquer Mount Fuji.',
    engine: '4.7L Windsor V8',
    drivetrain: 'RWD · 5-Speed ZF Manual',
    horsepower: '380 HP',
    torque: '440 Nm',
    zeroToHundred: '4.2 s',
    topSpeed: '330 km/h',
    weight: '1,217 kg',
    lengthM: 4.10,
    widthM: 1.78,
    heightM: 1.03,
    wheelbaseM: 2.41,
    frontTrackM: 1.40,
    rearTrackM: 1.40,
    defaultPaintId: 'gulf-blue',
    defaultWheelId: 'forged-5-spoke',
    defaultCaliperHex: 0x20242a,
    accentHex: '#ff6f1a',
    handling: {
      powerScale: 0.99,
      topSpeedScale: 0.98,
      gripScale: 0.97,
      rearBias: 0.96,
      brakeScale: 1.0,
      steerScale: 1.08,
      driftFalloff: 0.1,
      yawResponse: 1.06,
      redline: 7000,
      shiftUp: 6750,
      shiftDown: 3250,
      boostScale: 1.0,
      engineOrder: 1.0,
      exhaustTone: 0.96,
      exhaustPos: [0, 0.26, 2.18],
      exhaustPair: true
    },
    paints: [
      { id: 'gulf-blue', name: 'Gulf Powder Blue', hex: 0x62a9d6, metalness: 0.35, roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0xff6f1a },
      { id: 'renaissance-red', name: 'Guardsman Red', hex: 0xb81d24, metalness: 0.34, roughness: 0.23, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0x1b1d21 },
      { id: 'nitro-yellow', name: 'Le Mans Yellow', hex: 0xebb715, metalness: 0.26, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0xc91b22 },
      { id: 'phantom-matte', name: 'Gunmetal Grey', hex: 0x4b4f56, metalness: 0.55, roughness: 0.36, clearcoat: 0.6, clearcoatRoughness: 0.2, caliperHex: 0xc91b22 },
      { id: 'absolute-zero', name: 'Wimbledon White', hex: 0xf1f3f5, metalness: 0.2, roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0x1b4f9c },
      { id: 'nocturnal', name: 'Raven Black', hex: 0x15181d, metalness: 0.75, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0xe6a119 }
    ]
  },
  {
    id: 'bmw-m4',
    brand: 'BMW',
    name: 'M2 Special Edition',
    generation: '2018 SE',
    badge: 'SPECIAL EDITION',
    tagline: 'Compact wide-body Asphalt 8 track weapon built to slide.',
    engine: '3.0L Twin-Turbo Inline-6 (N55)',
    drivetrain: 'RWD · 7-Speed DCT',
    horsepower: '365 HP',
    torque: '465 Nm',
    zeroToHundred: '4.1 s',
    topSpeed: '270 km/h',
    weight: '1,495 kg',
    lengthM: 4.47,
    widthM: 1.89,
    heightM: 1.39,
    wheelbaseM: 2.86,
    frontTrackM: 1.62,
    rearTrackM: 1.61,
    defaultPaintId: 'isle-of-man',
    defaultWheelId: 'aero-carbon',
    defaultCaliperHex: 0xc91b22,
    accentHex: '#188868',
    handling: {
      powerScale: 1.05,
      topSpeedScale: 1.04,
      gripScale: 1.01,
      rearBias: 0.82,
      brakeScale: 1.05,
      steerScale: 1.02,
      driftFalloff: 0.12,
      yawResponse: 0.99,
      redline: 7200,
      shiftUp: 6950,
      shiftDown: 3400,
      boostScale: 1.08,
      engineOrder: 1.0,
      exhaustTone: 0.89,
      exhaustPos: [0, 0.26, 2.38],
      exhaustPair: true
    },
    paints: [
      { id: 'isle-of-man', name: 'Isle of Man Green', hex: 0x0d5c46, metalness: 0.82, roughness: 0.21, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0xc91b22 },
      { id: 'sao-paulo', name: 'São Paulo Yellow', hex: 0xcfd618, metalness: 0.24, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.06, caliperHex: 0x163992 },
      { id: 'toronto-red', name: 'Toronto Red', hex: 0xb6231f, metalness: 0.72, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0x1e2024 },
      { id: 'portimao-blue', name: 'Portimao Blue', hex: 0x16418a, metalness: 0.84, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0xc91b22 },
      { id: 'brooklyn-grey', name: 'Brooklyn Grey', hex: 0x9aa2aa, metalness: 0.45, roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.06, caliperHex: 0xc91b22 },
      { id: 'black-sapphire', name: 'Black Sapphire', hex: 0x14171c, metalness: 0.82, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0xd4a428 }
    ]
  },
  {
    id: 'lamborghini-huracan',
    brand: 'Mazda',
    name: '787B',
    generation: '1991 #55',
    badge: '4-ROTOR LEGEND',
    tagline: 'Screaming 2.6L quad-rotor Le Mans prototype.',
    engine: '2.6L 4-Rotor R26B (NA)',
    drivetrain: 'RWD · 5-Speed Manual',
    horsepower: '700 HP',
    torque: '608 Nm',
    zeroToHundred: '2.8 s',
    topSpeed: '340 km/h',
    weight: '830 kg',
    lengthM: 4.78,
    widthM: 1.99,
    heightM: 1.02,
    wheelbaseM: 2.66,
    frontTrackM: 1.54,
    rearTrackM: 1.51,
    defaultPaintId: 'renown-orange',
    defaultWheelId: 'aero-carbon',
    defaultCaliperHex: 0xff5a00,
    accentHex: '#ff5a00',
    handling: {
      powerScale: 1.14,
      topSpeedScale: 1.14,
      gripScale: 1.09,
      rearBias: 0.72,
      brakeScale: 1.12,
      steerScale: 1.1,
      driftFalloff: 0.14,
      yawResponse: 1.08,
      redline: 8600,
      shiftUp: 8300,
      shiftDown: 3900,
      boostScale: 0.35, // Naturally aspirated feel
      engineOrder: 1.66, // V10 harmonic scream
      exhaustTone: 1.48,
      exhaustPos: [0, 0.44, 2.18],
      exhaustPair: true
    },
    paints: [
      { id: 'renown-orange', name: 'Renown Charge Orange', hex: 0xff5a00, metalness: 0.45, roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0x1e2024 },
      { id: 'mazda-green', name: 'Renown Racing Green', hex: 0x0c7a43, metalness: 0.42, roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0xff5a00 },
      { id: 'lemans-white', name: 'Le Mans White', hex: 0xf1f3f5, metalness: 0.25, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0xff5a00 },
      { id: 'nero-noctis', name: 'Stealth Carbon Black', hex: 0x14171c, metalness: 0.72, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05, caliperHex: 0xff5a00 }
    ]
  }
]

export const DEFAULT_CAR_ID: CarId = 'porsche-911'

export function getVehicle(id: string | undefined): VehicleSpec {
  return VEHICLES.find(v => v.id === id) ?? VEHICLES[0]
}

export function getPaint(vehicle: VehicleSpec, paintId: string | undefined): PaintOption {
  return vehicle.paints.find(p => p.id === paintId) ?? vehicle.paints[0] ?? SHARED_PAINTS[0]
}

export function getWheel(wheelId: string | undefined): WheelOption {
  return WHEELS.find(w => w.id === wheelId) ?? WHEELS[0]
}
