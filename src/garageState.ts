import {
  DEFAULT_CAR_ID,
  type CarId,
  type ExhaustFinishId,
  type SkirtsId,
  type SplitterId,
  type SpoilerId,
  type TintId,
  type WeatherId,
  type WheelFinishId,
  type WheelId,
  getPaint,
  getVehicle,
  getWheel
} from './vehicles.ts'

export type TrackMapId = 'fuji' | 'suzuka'

export interface GarageSelection {
  carId: CarId
  paintId: string
  customPaintHex?: number
  wheelId: WheelId
  wheelFinishId: WheelFinishId
  splitter: SplitterId
  spoiler: SpoilerId
  skirts: SkirtsId
  exhaust: ExhaustFinishId
  tint: TintId
  weather: WeatherId
  trackMap: TrackMapId
}

const STORAGE_KEY = 'fuji-drift-garage-v2'

let activeSelection: GarageSelection = loadSelection()
let customPhysicsEnabled = false
const listeners = new Set<(selection: GarageSelection) => void>()

function loadSelection(): GarageSelection {
  const fallback = getVehicle(DEFAULT_CAR_ID)
  const defaultSel: GarageSelection = {
    carId: fallback.id,
    paintId: fallback.defaultPaintId,
    customPaintHex: undefined,
    wheelId: fallback.defaultWheelId,
    wheelFinishId: 'default',
    splitter: 'stock',
    spoiler: 'stock',
    skirts: 'stock',
    exhaust: 'chrome',
    tint: 'medium',
    weather: 'clear',
    trackMap: 'fuji'
  }
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null
    if (!raw) return defaultSel
    const parsed = JSON.parse(raw) as Partial<GarageSelection>
    const vehicle = getVehicle(parsed.carId)
    const paint = getPaint(vehicle, parsed.paintId)
    const wheel = getWheel(parsed.wheelId)
    return {
      carId: vehicle.id,
      paintId: paint.id,
      customPaintHex: typeof parsed.customPaintHex === 'number' ? parsed.customPaintHex : undefined,
      wheelId: wheel.id,
      wheelFinishId: parsed.wheelFinishId ?? 'default',
      splitter: parsed.splitter ?? 'stock',
      spoiler: parsed.spoiler ?? 'stock',
      skirts: parsed.skirts ?? 'stock',
      exhaust: parsed.exhaust ?? 'chrome',
      tint: parsed.tint ?? 'medium',
      weather: parsed.weather ?? 'clear',
      trackMap: parsed.trackMap ?? 'fuji'
    }
  } catch {
    return defaultSel
  }
}

export function getSelection(): GarageSelection {
  return activeSelection
}

export function getActiveVehicle() {
  return getVehicle(activeSelection.carId)
}

export function setSelection(next: Partial<GarageSelection>) {
  const carChanged = next.carId !== undefined && next.carId !== activeSelection.carId
  const vehicle = getVehicle(next.carId ?? activeSelection.carId)
  const paintId = next.paintId
    ? getPaint(vehicle, next.paintId).id
    : carChanged
      ? vehicle.defaultPaintId
      : getPaint(vehicle, activeSelection.paintId).id
  const customPaintHex =
    'customPaintHex' in next
      ? next.customPaintHex
      : next.paintId || carChanged
        ? undefined
        : activeSelection.customPaintHex
  const wheelId = next.wheelId
    ? getWheel(next.wheelId).id
    : carChanged
      ? vehicle.defaultWheelId
      : getWheel(activeSelection.wheelId).id
  activeSelection = {
    carId: vehicle.id,
    paintId,
    customPaintHex,
    wheelId,
    wheelFinishId: next.wheelFinishId ?? (carChanged ? 'default' : activeSelection.wheelFinishId),
    splitter: next.splitter ?? activeSelection.splitter,
    spoiler: next.spoiler ?? activeSelection.spoiler,
    skirts: next.skirts ?? activeSelection.skirts,
    exhaust: next.exhaust ?? activeSelection.exhaust,
    tint: next.tint ?? activeSelection.tint,
    weather: next.weather ?? activeSelection.weather,
    trackMap: next.trackMap ?? activeSelection.trackMap
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(activeSelection))
    }
  } catch {
    // Storage may be unavailable in private browsing.
  }
  for (const listener of listeners) listener(activeSelection)
  return activeSelection
}

export function onSelectionChange(listener: (selection: GarageSelection) => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// Unit tests run baseline R34 physics directly via driving.ts.
// The live browser game enables per-vehicle handling when entering gameplay.
export function enableVehiclePhysics(enabled: boolean) {
  customPhysicsEnabled = enabled
}

export function isVehiclePhysicsEnabled() {
  return customPhysicsEnabled
}
