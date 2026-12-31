import { showMap, type MapChoice } from './mapMenu.ts'
import { showGarage, getSelectedCarLabel } from './garage.ts'
import { enableVehiclePhysics, getSelection, setSelection } from './garageState.ts'
import { WEATHER_MODES, type CarId, type WeatherId } from './vehicles.ts'
import { mp } from './multiplayer.ts'
import { updateMinimap } from './minimap.ts'
import { cancelF1Lights, isLaunchLocked, startF1Lights } from './startLights.ts'
import { tryLoadGLBCar, type LoadedGLBCar } from './glbCarLoader.ts'
import { createCarModel, type CarRig } from './carModels.ts'
import { buildWorld, worldRenderer } from './world.ts'
import { installTerrainOcclusion } from './visibility.ts'
import { renderScale } from './resolution.ts'
import { glassSpray } from './spray.ts'
import { filmFormat, lens } from './lens.ts'
import { valley } from './light.ts'
import * as T from 'three'
import { bed, carShadow } from './materials.ts'
import { V, windTime } from './geometry.ts'
import { ground, length, lookout, lookoutDistance, meters, nearby, surface, views, villagePiers, wrap } from './map.ts'
import { roadStones } from './roadStones.ts'
import {
  chaseCamera,
  chasePose,
  chaseViews,
  downhillStart,
  drivingPose,
  linkStart,
  practiceStart,
  renderCar
} from './chase.ts'
import { readout, updateInstruments } from './instruments.ts'
import { drive, resetBrokenFences, setFenceBreakHandler, spawn, step } from './driving.ts'
import { circuit, driftAngle, Lap, maxTicks } from './competition.ts'
import { lapTime, reportLap, resetLaps } from './leaderboard.ts'
import { driveKeys, drivingInput } from './input.ts'
import { forestDust, gravelDust } from './dust.ts'
import { recordLap, replays } from './replay.ts'
import type { sound } from './sound.ts'
import { harbourMirror } from './lake.ts'
import { daylight, sunDirection, villageLight } from './daylight.ts'

const canvas = document.querySelector('canvas')!
const loading = document.querySelector<HTMLElement>('#loading')!
const renderer = worldRenderer(canvas)
const { scene, sun, skyLight, sky, probe, props, time, roadMesh, flutter, showMeadow,
  vehicle, floatBoats, reflectMountains } = await buildWorld(renderer, fraction => {
  loading.style.setProperty('--ready', String(.07 + .77 * fraction))
}).catch(error => {
  const detail = error instanceof Error ? error.message : String(error)
  loading.textContent = `Could not load the scene (${detail.slice(0, 90)}). Tap to reload.`
  loading.style.pointerEvents = 'auto'
  loading.style.cursor = 'pointer'
  loading.onclick = () => location.reload()
  throw error
})
const warmSun = sun.color.clone()
const clearSun = new T.Color(1, .801, .568)
const reflectBoats = harbourMirror(renderer, scene)
const spray = glassSpray(bed)
const photograph = lens(renderer, sun, spray)
let audio: ReturnType<typeof sound>
const drawShadow = carShadow(vehicle.car, sunDirection)
const motes = forestDust(scene, sun.shadow)

const camera = new T.PerspectiveCamera(28, 1, 0.24, 11000)
roadStones(scene, roadMesh.geometry, camera)
const dust = gravelDust(renderer, scene, roadMesh.geometry, sun.shadow, spray, camera)
installTerrainOcclusion(scene, camera, props.cover.terrain)
const fog = new T.FogExp2(0xbde2fa, 0.00091)
const title = document.querySelector('h1')!,
  subtitle = document.querySelector('#subtitle')!
const north = document.querySelector('#north svg') as SVGElement
let replay: ReturnType<typeof recordLap> | undefined
let replayTime = 0
const status = document.querySelector('#status')!
const points = document.querySelector('#points')!
const combo = document.querySelector('#combo')!
const timer = document.querySelector('#lap-clock')!
const distance = document.querySelector('#lap-distance')!
const progress = document.querySelector<HTMLProgressElement>('#lap-progress')!
const lapNumber = document.querySelector('#lap-number')!
let lap: Lap
let round = 1
const keys = new Set<string>()
let car = spawn(0)
let input = drivingInput(keys)
const previous = { ...car }
let elapsed = 0
let startStation = 0
let mode: 'map' | 'route' | 'view' | 'drive' | 'replay' = 'map',
  s = 0,
  playing = false,
  heading = 0,
  pitch = 0
type DriveCamMode = 'chase' | 'close' | 'bumper' | 'cinematic'
const driveCamModes: { id: DriveCamMode; label: string }[] = [
  { id: 'chase', label: 'Chase' },
  { id: 'close', label: 'Close' },
  { id: 'bumper', label: 'Bumper' },
  { id: 'cinematic', label: 'Cinematic' }
]
let driveCam: DriveCamMode = 'chase'
let cinematicAngle = 0
let weather: WeatherId = getSelection().weather
const camBtn = document.querySelector<HTMLButtonElement>('#cam-mode')
const weatherBtn = document.querySelector<HTMLButtonElement>('#weather-mode')
function applyWeatherUI() {
  const label = WEATHER_MODES.find(w => w.id === weather)?.label ?? 'Clear'
  if (weatherBtn) weatherBtn.textContent = label
  document.body.classList.toggle('weather-rain', weather === 'rain')
  document.body.classList.toggle('weather-night', weather === 'night')
}
function applyCamUI() {
  const label = driveCamModes.find(c => c.id === driveCam)?.label ?? 'Chase'
  if (camBtn) camBtn.textContent = label
}
function cycleWeather() {
  const idx = WEATHER_MODES.findIndex(w => w.id === weather)
  weather = WEATHER_MODES[(idx + 1) % WEATHER_MODES.length].id
  setSelection({ weather })
  applyWeatherUI()
}
function cycleCamera() {
  const idx = driveCamModes.findIndex(c => c.id === driveCam)
  driveCam = driveCamModes[(idx + 1) % driveCamModes.length].id
  cinematicAngle = 0
  applyCamUI()
}
camBtn?.addEventListener('click', cycleCamera)
weatherBtn?.addEventListener('click', cycleWeather)
document.querySelector<HTMLButtonElement>('#garage-hud')?.addEventListener('click', () => {
  if (mode !== 'map') void openGarage()
})
applyWeatherUI()
applyCamUI()
let baseFov = camera.fov
function fit() {
  camera.aspect = innerWidth / innerHeight
  camera.fov = Math.min(88, (2 * Math.atan(Math.tan((38 * Math.PI) / 180) / camera.aspect) * 180) / Math.PI)
  // A short landscape viewport needs extra headroom above the controls for Fuji.
  if (vehicle.car.visible) camera.fov = T.MathUtils.clamp(camera.fov, innerHeight <= 540 ? 52 : 47.5, 75)
  baseFov = camera.fov
  camera.updateProjectionMatrix()
}
const quality = renderScale()
let scale = 1
function pixelRatio() {
  const pixels = innerWidth * innerHeight
  const full = Math.min(devicePixelRatio, 1.65, Math.sqrt(2304000 / pixels))
  const floor = scale < 0.7 ? 640000 : 900000
  return Math.min(full, Math.max(Math.sqrt(floor / pixels), full * scale))
}
function resize() {
  renderer.setPixelRatio(pixelRatio())
  renderer.setSize(innerWidth, innerHeight, false)
  fit()
}
function change(next: typeof mode) {
  if (mode === 'drive' || next === 'drive') resetLaps()
  if (next !== mode) dust.clear()
  if (next !== 'replay') replay = undefined
  if (next !== mode && (mode === 'drive' || next === 'drive' || mode === 'replay' || next === 'replay')) {
    document.body.classList.remove('clean')
  }
  mode = next
  keys.clear()
  vehicle.car.visible = mode === 'route' || mode === 'drive' || mode === 'replay'
  document.body.classList.toggle('driving', mode === 'drive')
  document.body.classList.toggle('replay', mode === 'replay')
  document.body.classList.toggle('chase', vehicle.car.visible)
  pitch = 0
  heading = 0
  playing = false
  fit()
}
async function overview() {
  change('map')
  renderer.setAnimationLoop(null)
  loading.remove()
  audio.update(undefined, 0, 1, dust.patches)
  const choice = await showMap(s, audio)
  resume(choice)
  restartFrames()
}
function restartFrames() {
  if (mode === 'map') return
  last = performance.now()
  renderer.setAnimationLoop(renderFrame)
}
async function openGarage() {
  cancelF1Lights()
  change('map')
  renderer.setAnimationLoop(null)
  loading.remove()
  audio.update(undefined, 0, 1, dust.patches)
  const choice = await showGarage(audio)
  vehicle.refreshSelection()
  if (choice === 'map') {
    const mapChoice = await showMap(s, audio)
    resume(mapChoice)
  } else {
    startDriving()
  }
  restartFrames()
  if (mp.active && mode === 'drive') {
    startF1Lights(6600)
  }
}
function preview(position: number, animate = false) {
  if (mode !== 'route') {
    change('route')
    title.textContent = 'North Shore'
    subtitle.textContent = getSelectedCarLabel() + '  ·  Chase camera'
  }
  if (s !== position) dust.clear()
  s = position === length ? length : wrap(position)
  playing = animate
}
function clock(seconds: number) {
  const tenths = Math.floor(seconds * 10)
  const whole = String(Math.floor(tenths / 10) % 60).padStart(2, '0')
  return Math.floor(tenths / 600) + ':' + whole + '.' + tenths % 10
}
function driftLabel() {
  const angle = driftAngle(car)
  if (!angle) return ''
  return (angle > 0 ? 'Right' : 'Left') + ' drift · ' + Math.abs(angle) + '°'
}
function showReplay(seconds: number) {
  if (!replay) return
  replayTime = T.MathUtils.clamp(seconds, 0, replay.seconds)
  const finished = replayTime === replay.seconds
  if (finished) playing = false
  const sample = replay.sample(replayTime)
  car = sample.car
  input = sample.input
  s = finished ? length : car.s
  readout(subtitle, finished
    ? 'Lap complete  ·  ' + clock(replay.seconds) + '  ·  ' + replay.average.toFixed(1) + ' km/h average'
    : 'Lap replay  ·  ' + (driftLabel() || surface(s)))
}
function seekReplay(seconds: number) {
  dust.clear()
  playing = false
  showReplay(seconds)
}
// Keep each driver's recording so returning to a lap never reruns the driver.
const recordings = new Map<typeof replays[number], ReturnType<typeof recordLap>>()
function watchLap(profile: typeof replays[number], start = 0) {
  replay = recordings.get(profile)
  if (!replay) {
    replay = recordLap(profile)
    recordings.set(profile, replay)
  }
  change('replay')
  title.textContent = profile.name
  seekReplay(start)
  playing = replayTime < replay.seconds
}
function togglePlayback() {
  if (!replay) return preview(s, !playing)
  if (replayTime === replay.seconds) seekReplay(0)
  playing = !playing
}
function startDriving(recover = false) {
  if (mp.active && !recover) {
    // Always start multiplayer races on the iconic sunny cherry-blossom village straight (s = 0)
    s = 0
  }
  if (mode !== 'drive') startStation = s
  change('drive')
  let spawnS = s
  if (mp.active && !recover) {
    // 2×2 staggered F1 grid formation (P1 front-left, P2 front-right, P3 rear-left, P4 rear-right)
    const row = Math.floor(mp.slot / 2)
    spawnS = wrap(s - (row * 9) / meters)
  }
  const fresh = spawn(spawnS)
  if (mp.active && !recover) {
    const col = (mp.slot % 2 === 0 ? -2.2 : 2.2) / meters
    fresh.x += Math.cos(fresh.yaw) * col
    fresh.z += Math.sin(fresh.yaw) * col
  }
  if (recover) {
    fresh.mudLeft = car.mudLeft
    fresh.mudRight = car.mudRight
  }
  car = fresh
  lap = new Lap(car.s)
  round = 1
  Object.assign(previous, car)
  dust.clear()
  if (!recover) resetBrokenFences()
  elapsed = 0
  canvas.focus({ preventScroll: true })
  simulate(0)
}
let padIndex: number | undefined
window.addEventListener('gamepadconnected', ({ gamepad }) => {
  if (gamepad.mapping === 'standard') padIndex = gamepad.index
})
window.addEventListener('gamepaddisconnected', ({ gamepad }) => {
  if (gamepad.index === padIndex) padIndex = undefined
})
function simulate(dt: number) {
  const pad =
    padIndex !== undefined && document.hasFocus()
      ? (navigator.getGamepads()[padIndex] ?? undefined)
      : undefined
  input = drivingInput(keys, pad)
  if (isLaunchLocked()) {
    // Hard-freeze the car on the starting grid until the green light (zero forward/reverse/roll, clock at 0:00.000)
    input = { ...input, throttle: 0, brake: 0, nitro: false, handbrake: true }
    car.forward = 0
    car.sideways = 0
    car.yawRate = 0
    Object.assign(previous, car)
    elapsed = 0
  } else {
    elapsed += dt
    while (elapsed >= step) {
      elapsed -= step
      if (round === 1 && !lap.ticks && !input.throttle && !input.brake && !input.nitro) continue
      Object.assign(previous, car)
      const boundaryHit = drive(car, input)
      let mpHit = false
      if (mp.active) {
        const minSep = 2.4 / meters
        const remotes = mp.getRemotes()
        for (let i = 0; i < remotes.length; i++) {
          const r = remotes[i]
          const dx = car.x - r.x
          const dz = car.z - r.z
          const dSq = dx * dx + dz * dz
          if (dSq > 0.0001 && dSq < minSep * minSep) {
            const d = Math.sqrt(dSq)
            const nx = dx / d
            const nz = dz / d
            const pen = minSep - d
            car.x += nx * pen * 0.65
            car.z += nz * pen * 0.65
            const sin = Math.sin(car.yaw), cos = Math.cos(car.yaw)
            const along = nx * sin - nz * cos
            const across = nx * cos + nz * sin
            const vn = along * car.forward + across * car.sideways
            if (vn < 0) {
              car.impact = Math.max(car.impact, -vn)
              car.forward -= 1.18 * vn * along
              car.sideways -= 1.18 * vn * across
              car.forward *= 0.72
              car.sideways *= 0.72
            }
            mpHit = true
          }
        }
      }
      const hit = boundaryHit || mpHit
      if (lap.ticks < maxTicks) {
        lap.record(input)
        lap.advance(car, hit)
        if (lap.finished) {
          reportLap(lap, round++)
          lap = lap.next(car)
        }
      }
      if (car.recovered) {
        Object.assign(previous, car)
        dust.clear()
      }
    }
  }
  s = car.s
  if (document.body.classList.contains('clean')) return
  const result = lap.result
  readout(lapNumber, String(round))
  readout(points, result.points.toLocaleString('en-US'))
  readout(combo, lap.combo > 1 ? lap.combo + '×' : '')
  readout(timer, lap.ticks >= maxTicks && !lap.finished ? 'Time limit · R to reset' : lapTime(result.ms))
  readout(distance, result.distance + ' m drift')
  progress.value = Math.max(0, lap.progress / circuit)
  const drift = driftLabel()
  if (drift) readout(status, drift)
  else if (car.forward < -0.1) readout(status, 'Reverse')
  else if (input.handbrake) readout(status, 'Handbrake')
  else readout(status, car.braking ? 'Braking' : getSelectedCarLabel())
}
function viewpoint(index: number) {
  const [name, x, z, azimuth, village] = views[index]
  change('view')
  title.textContent = name
  subtitle.textContent = 'North Shore  /  ' + String(index + 1).padStart(2, '0')
  const road = nearby(x, z)
  // Beyond the spatial index, Drive starts at the corresponding turnoff.
  const turnoff = index === 9 ? villagePiers[0].path[0] : village?.turnoff
  s = turnoff ? nearby(...turnoff).s : Number.isFinite(road.d) ? road.s : nearby(x, 755).s
  const y = road.d < 6 ? road.y : ground(x, z)
  const eye = village?.eye ?? (index === 1 ? 3.48 : index === 5 ? 3.14 : 2.3)
  camera.position.set(x, y + eye / meters, z)
  heading = (azimuth * Math.PI) / 180
  pitch = village?.pitch ?? (index === 3 ? lookout.pitch : index === 1 ? 0.084 : -0.035)
}
function practice(linked = false) {
  s = linked ? linkStart : practiceStart
  startStation = s
  startDriving()
}
function showChase(station: number) {
  preview(station)
  heading = pitch = 0
}
function resume(choice: MapChoice) {
  if (choice instanceof HashChangeEvent) launch()
  else if ('key' in choice) {
    handleKey(choice.key)
    if (!choice.held) keys.delete(choice.key.code)
  } else if (choice.action === 'preview') preview(choice.station)
  else {
    s = choice.station
    startDriving()
  }
}
document.querySelector('#north')!.addEventListener('click', () => {
  if (mode !== 'map') overview()
})
for (const button of document.querySelectorAll<HTMLButtonElement>('#pedals button')) {
  const key = button.dataset.key!
  button.onpointerdown = (e) => {
    e.preventDefault()
    button.setPointerCapture(e.pointerId)
    audio.unlock()
    keys.add(key)
  }
  button.onlostpointercapture = () => keys.delete(key)
}
window.onblur = () => keys.clear()
window.onkeyup = (e) => keys.delete(e.code)
window.onkeydown = e => {
  if (mode !== 'map') handleKey(e)
}
function handleKey(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey) return
  if (e.code === 'KeyN' && !e.repeat && (mode === 'drive' || replay)) audio.toggle()
  if (!e.repeat && ((replay && e.code === 'Space') ||
    (mode === 'drive' && driveKeys.has(e.code)) || e.code === 'KeyW' || e.code === 'ArrowUp')) audio.unlock()
  if (replay && e.code === 'KeyR' && !e.repeat) {
    seekReplay(0)
    playing = true
  }
  if (mode !== 'drive' && !e.repeat && (e.code === 'KeyW' || e.code === 'ArrowUp')) startDriving()
  if (mode === 'drive') {
    if (e.code === 'KeyR' && !e.repeat) {
      if (e.shiftKey) s = startStation
      startDriving(!e.shiftKey)
    }
    if (driveKeys.has(e.code)) {
      e.preventDefault()
      keys.add(e.code)
      return
    }
    if (e.code === 'KeyC') return
  }
  if (
    e.code === 'Space' &&
    e.target instanceof HTMLButtonElement &&
    e.target.matches(':focus-visible') &&
    mode !== 'route' && !replay
  )
    return
  if (e.code === 'Space') {
    e.preventDefault()
    if (!e.repeat) togglePlayback()
  }
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault()
    const direction = e.key === 'ArrowRight' ? 1 : -1
    if (replay) seekReplay(replayTime + direction * (e.shiftKey ? 0.1 : 5))
    else preview(s + direction * (e.shiftKey ? 50 : 5))
  }
  if (e.code === 'KeyM' || e.key === 'Escape') overview()
  if (e.code === 'KeyG' && !e.repeat) void openGarage()
  if (e.code === 'KeyV' && !e.repeat && mode === 'drive') cycleCamera()
  if (e.code === 'KeyT' && !e.repeat) cycleWeather()
  if (e.code === 'KeyC') {
    if (mode === 'route' || replay) heading = pitch = 0
    else showChase(downhillStart)
  }
  if (e.code === 'KeyH' && !e.repeat) document.body.classList.toggle('clean')
  if (/^[0-9]$/.test(e.key)) viewpoint((Number(e.key) + 9) % 10)
}
const touch = matchMedia('(any-pointer: coarse)')
const pointer = new T.Vector2()
canvas.addEventListener('pointerdown', (e) => {
  pointer.set(e.clientX, e.clientY)
  canvas.setPointerCapture(e.pointerId)
})
canvas.addEventListener('pointermove', (e) => {
  if (mode === 'map' || mode === 'drive' || !e.buttons) return
  heading += e.movementX * 0.004
  const dy = e.movementY * 0.004
  pitch =
    mode === 'route' || replay ? T.MathUtils.clamp(pitch - dy, -0.1, 1.1) : T.MathUtils.clamp(pitch - dy, -1.35, 1.35)
})
canvas.addEventListener('dblclick', () => {
  if (mode === 'route' || replay) heading = pitch = 0
})
canvas.addEventListener('pointerup', (e) => {
  if (pointer.distanceTo(new T.Vector2(e.clientX, e.clientY)) > 5) return
  if ((mode === 'drive' || replay) && e.pointerType === 'touch') document.body.classList.toggle('clean')
})

function positionCamera() {
  if (vehicle.car.visible) {
    const driving = replay ? car : mode === 'drive' ? renderCar(previous, car, elapsed / step) : undefined
    const pose = driving ? drivingPose(driving) : chasePose(s)
    vehicle.update(s, pose, driving)
    const hud = !document.body.classList.contains('clean')
    if (driving && hud) updateInstruments(driving, input.brake)
    const pedalsVisible = mode === 'drive' && hud && touch.matches
    const inset = pedalsVisible ? (innerHeight <= 540 ? 80 : 112) : 0
    const bottom = Math.min(0.84, 1 - inset / innerHeight, 0.52 + camera.aspect * 0.22)
    if (mode === 'drive' && driving && driveCam === 'bumper') {
      const dPose = pose as ReturnType<typeof drivingPose>
      const nose = dPose.center.clone()
        .addScaledVector(dPose.direction, 2.35 / meters)
        .addScaledVector(new V(0, 1, 0), 0.78 / meters)
      camera.position.copy(nose)
      camera.fov = baseFov + 10 + dPose.rig.fovBoost * 0.7
      camera.updateProjectionMatrix()
      camera.lookAt(nose.clone().addScaledVector(dPose.direction, 18 / meters))
    } else if (mode === 'drive' && driving && driveCam === 'close') {
      const dPose = pose as ReturnType<typeof drivingPose>
      const closePose = {
        ...dPose,
        rig: { ...dPose.rig, behind: 4.55, height: 1.48, fovBoost: dPose.rig.fovBoost + 5 }
      }
      chaseCamera(camera, closePose, heading, pitch, bottom, baseFov)
    } else if (mode === 'drive' && driving && driveCam === 'cinematic') {
      cinematicAngle += 0.008
      const angle = Math.sin(cinematicAngle) * 0.72
      chaseCamera(camera, pose, angle, 0.08, 0.58, baseFov - 4)
    } else {
      chaseCamera(camera, pose, heading, pitch, bottom, baseFov)
    }
  } else {
    // The portrait field of view crops the summit off the right edge.
    // Keep the framing offset separate from the player's drag angle.
    const narrow = lookoutDistance(camera.position) < 1 ? Math.max(0, .74 - camera.aspect) : 0
    camera.rotation.set(pitch, -heading - narrow * .71, 0, 'YXZ')
  }
  const forward = camera.getWorldDirection(new V())
  north.style.transform = 'rotate(' + Math.atan2(-forward.x, -forward.z) + 'rad)'
  const shade = valley(camera.position)
  const ridge = 1 - T.MathUtils.smoothstep(lookoutDistance(camera.position), 12, 72)
  fog.density = 0.00123 + 0.0039 * shade - 0.00057 * ridge
  fog.color.setRGB(.18-.125*shade,.26-.186*shade,.38-.292*shade)
  daylight(camera.position, true)
  sun.color.copy(warmSun).lerp(clearSun, villageLight.value)
  sun.intensity = 5.65 + 0.83 * shade + .41 * villageLight.value
  skyLight.intensity = 1.64 - 0.38 * shade + 0.24 * ridge - .13 * villageLight.value

  // Dynamic weather & time-of-day atmosphere presets
  if (weather === 'sunset') {
    sun.color.setHex(0xff8e47)
    sun.intensity *= 0.88
    skyLight.intensity *= 0.82
    fog.color.setRGB(0.46, 0.24, 0.21)
    fog.density *= 1.35
    vehicle.setHeadlights(0.95)
  } else if (weather === 'night') {
    sun.color.setHex(0x6d93d6)
    sun.intensity = 0.95
    skyLight.intensity = 0.38
    fog.color.setRGB(0.04, 0.06, 0.12)
    fog.density = 0.0022
    vehicle.setHeadlights(1.85)
  } else if (weather === 'fog') {
    sun.intensity *= 0.72
    skyLight.intensity *= 1.05
    fog.color.setRGB(0.42, 0.48, 0.54)
    fog.density = 0.0036
    vehicle.setHeadlights(1.15)
  } else if (weather === 'rain') {
    sun.color.setHex(0x9fb4c8)
    sun.intensity *= 0.56
    skyLight.intensity *= 0.86
    fog.color.setRGB(0.18, 0.24, 0.31)
    fog.density = 0.0038
    vehicle.setHeadlights(1.3)
  } else {
    vehicle.setHeadlights(0.45)
  }
  scene.fog = fog
}

function launch() {
  const [id, value] = location.hash.slice(1).split('/')
  const profile = replays.find(p => p.id === id)
  const shot = chaseViews.find(v => v.id === id)
  const view = id === 'view' ? Number(value) - 1 : views.findIndex(v => v[4]?.id === id)
  if (profile) watchLap(profile, Number(value) || 0)
  else if (views[view]) viewpoint(view)
  else if (id === 'shrine-approach') viewpoint(1)
  else if (id === 'fuji-lookout') viewpoint(3)
  else if (id === 'timber-yard') viewpoint(5)
  else if (!location.hash || location.hash === '#map') overview()
  else if (location.hash === '#drift') practice()
  else if (location.hash === '#link') practice(true)
  else if (shot) showChase(shot.s)
  else {
    s = startStation = 0
    startDriving()
  }
}
window.onhashchange = () => {
  if (mode !== 'map') launch()
}
window.onresize = resize
const lastEye = new V()
let resting = 0

// positionCamera updates the world matrix before this test. Paused laps
// and scenic views can reuse the same instance lists while the shaders
// continue to animate. Check the unjittered projection for orbit and resize.
const lastView = new T.Matrix4(), lastProjection = new T.Matrix4()
let lastDensity = -1
function selectScenery() {
  const density = scene.fog ? fog.density : 0
  if (density === lastDensity && lastView.equals(camera.matrixWorld) &&
      lastProjection.equals(camera.projectionMatrix)) return
  lastDensity = density
  lastView.copy(camera.matrixWorld)
  lastProjection.copy(camera.projectionMatrix)
  showMeadow(camera)
  props.cull(camera, density)
}

// Warm up the same fog and linear output variants used by the driving
// camera, including materials first seen around a bend.
async function prepareDrive() {
  try {
    positionCamera()
    selectScenery()
    drawShadow(renderer)
    reflectMountains(renderer,camera.position)
    probe.update(vehicle.car.visible ? vehicle.car : camera)
    sky.position.copy(camera.position)
    // Metal also specializes pipelines by sample count on first draw.
    // Exercise the single-sample path before switching quality in motion.
    const warmup = new T.WebGLRenderTarget(16, 16, filmFormat(renderer))
    renderer.setRenderTarget(warmup)
    await Promise.race([
      renderer.compileAsync(scene, camera),
      new Promise<void>(resolve => setTimeout(resolve, 2500))
    ])
    renderer.render(scene, camera)
    renderer.setRenderTarget(null)
    warmup.dispose()
  } catch (err) {
    console.warn('prepareDrive fallback:', err)
    renderer.setRenderTarget(null)
  }
}
let last = 0
export async function startGame(soundEngine: ReturnType<typeof sound>, first?: MapChoice) {
  enableVehiclePhysics(true)
  audio = soundEngine
  resize()
  if (first) resume(first)
  else launch()
  if (mode === 'map') return
  await prepareDrive()
  loading.style.setProperty('--ready', '1')
  restartFrames()
  if (loading.isConnected) loading.remove()
  if (mp.active && mode === 'drive') {
    startF1Lights(6600)
  }
}

function renderFrame(now: number) {
  // The first animation timestamp can predate restartFrames by the time
  // spent loading shaders. Don't count that time as motion on frame two.
  now = Math.max(last, now)
  const interval = (now - last) / 1000
  const dt = T.MathUtils.clamp(interval, 0, 0.1)
  last = now
  if (mode === 'drive') simulate(dt)
  else if (replay && playing) showReplay(replayTime + dt)
  else if (playing) s = wrap(s + (dt * 22) / meters)
  positionCamera()
  const active = mode === 'drive' || (replay && playing)
  const forest = valley(camera.position)
  resting = lastEye.distanceToSquared(camera.position) < 0.00001 ? resting + dt : 0
  lastEye.copy(camera.position)
  const next = quality(interval, resting < 0.6)
  if (next !== scale) {
    scale = next
    if (pixelRatio() !== renderer.getPixelRatio()) renderer.setPixelRatio(pixelRatio())
  }
  try {
    drawShadow(renderer)
  } catch (err) {
    console.warn('car shadow skipped:', err)
  }
  if (replay) dust.update(playing ? dt : 0, vehicle.car, car)
  else if (mode === 'drive') dust.update(dt, vehicle.car, car)
  else if (mode === 'route') dust.update(playing ? dt : 0, vehicle.car)
  syncMultiplayerCars(dt)
  updateFenceDebris(dt)
  updateMinimap(
    mode === 'drive' && vehicle.car.visible ? { x: car.x, z: car.z, yaw: car.yaw, slot: mp.active ? mp.slot : 0 } : undefined,
    mp.active ? mp.getRemotes() : []
  )
  audio.update(active ? car : undefined, forest, 1, dust.patches)
  windTime.value = time.value = now / 1000
  motes(time.value, forest, canvas.height)
  floatBoats(time.value,camera.position)
  flutter(time.value,camera.position,mode==='drive'||replay ? car.forward : mode==='route'&&playing?22:0)
  selectScenery()
  reflectMountains(renderer,camera.position)
  try {
    probe.update(vehicle.car.visible ? vehicle.car : camera)
  } catch { /* ignore probe feedback */ }
  sky.position.copy(camera.position)
  reflectBoats(camera)
  try {
    photograph(scene, camera, vehicle.car, dt, scale)
  } catch (err) {
    console.warn('post-process fallback:', err)
    renderer.setRenderTarget(null)
    renderer.render(scene, camera)
  }
  if (loading.isConnected) loading.remove()
}

// ── 4-Player Online Multiplayer Remote Car Sync ──
interface RemoteCarEntry {
  group: T.Group
  carId: CarId
  glb?: LoadedGLBCar
  rig?: CarRig
  targetPos: T.Vector3
  targetYaw: number
  loading: boolean
}

const remoteCars = new Map<string, RemoteCarEntry>()

function createNameSprite(name: string, slot: number): T.Sprite {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 64
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = 'rgba(10, 14, 20, 0.82)'
  ctx.beginPath()
  ctx.roundRect(12, 10, 232, 44, 10)
  ctx.fill()
  ctx.strokeStyle = slot === 0 ? '#e1262d' : '#ffbd38'
  ctx.lineWidth = 3
  ctx.stroke()
  ctx.fillStyle = '#ffffff'
  ctx.font = '800 24px system-ui, "Segoe UI", sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(`P${slot + 1} · ${name.slice(0, 12)}`, 128, 33)
  const tex = new T.CanvasTexture(canvas)
  tex.colorSpace = T.SRGBColorSpace
  const mat = new T.SpriteMaterial({ map: tex, depthTest: false, transparent: true })
  const sprite = new T.Sprite(mat)
  sprite.scale.set(3.4, 0.85, 1)
  sprite.position.set(0, 2.35, 0)
  sprite.renderOrder = 10
  return sprite
}

function disposeRemote(entry: RemoteCarEntry) {
  scene.remove(entry.group)
  entry.glb?.dispose()
  entry.rig?.dispose()
}

function syncMultiplayerCars(dt: number) {
  if (!mp.active) {
    if (remoteCars.size > 0) {
      remoteCars.forEach(disposeRemote)
      remoteCars.clear()
    }
    return
  }

  // Broadcast local car state at ~20 Hz while driving
  if (mode === 'drive' && vehicle.car.visible) {
    const pose = drivingPose(car)
    mp.sendState({
      name: localStorage.getItem('dfs-driver-name') || 'Driver',
      carId: getSelection().carId,
      x: pose.center.x,
      y: pose.center.y,
      z: pose.center.z,
      yaw: Math.atan2(pose.direction.x, pose.direction.z),
      speed: car.forward,
      steer: car.steering,
      braking: car.braking,
      lap: round,
      driftPts: Math.round(lap.result.points)
    })
  }

  const remotes = mp.getRemotes()
  const activeIds = new Set(remotes.map(r => r.id))

  for (const [id, entry] of remoteCars) {
    if (!activeIds.has(id)) {
      disposeRemote(entry)
      remoteCars.delete(id)
    }
  }

  const alpha = Math.min(1, dt * 12)
  for (const r of remotes) {
    let entry = remoteCars.get(r.id)
    if (!entry || entry.carId !== r.carId) {
      if (entry) disposeRemote(entry)
      const group = new T.Group()
      group.scale.setScalar(1 / meters)
      group.position.set(r.x, r.y, r.z)
      group.rotation.y = r.yaw + Math.PI
      group.add(createNameSprite(r.name, r.slot))
      scene.add(group)
      entry = {
        group,
        carId: r.carId,
        targetPos: new T.Vector3(r.x, r.y, r.z),
        targetYaw: r.yaw + Math.PI,
        loading: true
      }
      remoteCars.set(r.id, entry)
      const currentEntry = entry
      void tryLoadGLBCar(r.carId, undefined).then(glb => {
        if (remoteCars.get(r.id) !== currentEntry) {
          glb?.dispose()
          return
        }
        if (glb) {
          glb.setHeadlights(0.85)
          currentEntry.glb = glb
          currentEntry.group.add(glb.group)
        } else {
          const rig = createCarModel(r.carId)
          rig.setHeadlights(0.85)
          currentEntry.rig = rig
          currentEntry.group.add(rig.group)
        }
        currentEntry.loading = false
      })
    }

    entry.targetPos.set(r.x, r.y, r.z)
    entry.targetYaw = r.yaw + Math.PI
    entry.group.position.lerp(entry.targetPos, alpha)
    let diff = entry.targetYaw - entry.group.rotation.y
    while (diff > Math.PI) diff -= Math.PI * 2
    while (diff < -Math.PI) diff += Math.PI * 2
    entry.group.rotation.y += diff * alpha
    entry.glb?.setBraking(r.braking, r.speed)
    entry.rig?.setBraking(r.braking, r.speed)
  }
}

// ── Breakable Fence Debris Burst ──
interface DebrisPiece {
  mesh: T.Mesh
  vx: number
  vy: number
  vz: number
  rx: number
  ry: number
  life: number
}
const fenceDebris: DebrisPiece[] = []
const debrisGeo = new T.BoxGeometry(0.16, 0.04, 0.65)
const debrisWoodMat = new T.MeshStandardMaterial({ color: 0x8b6742, roughness: 0.9 })
const debrisMetalMat = new T.MeshStandardMaterial({ color: 0xbac2cb, metalness: 0.75, roughness: 0.35 })

setFenceBreakHandler((x, y, z, nx, nz, impact) => {
  const speed = Math.min(20, Math.max(6, impact))
  for (let i = 0; i < 16; i++) {
    const mesh = new T.Mesh(debrisGeo, i % 3 === 0 ? debrisMetalMat : debrisWoodMat)
    const sScale = 0.7 + Math.random() * 1.1
    mesh.scale.set(sScale / meters, sScale / meters, sScale / meters)
    mesh.position.set(
      x + (Math.random() - 0.5) * 0.6,
      y + (Math.random() - 0.2) * 0.4,
      z + (Math.random() - 0.5) * 0.6
    )
    scene.add(mesh)
    fenceDebris.push({
      mesh,
      vx: (nx * (0.4 + Math.random() * 0.9) + (Math.random() - 0.5) * 1.1) * speed / meters,
      vy: (2.8 + Math.random() * 5.2) / meters,
      vz: (nz * (0.4 + Math.random() * 0.9) + (Math.random() - 0.5) * 1.1) * speed / meters,
      rx: (Math.random() - 0.5) * 12,
      ry: (Math.random() - 0.5) * 12,
      life: 2.2 + Math.random() * 0.9
    })
  }
})

function updateFenceDebris(dt: number) {
  for (let i = fenceDebris.length - 1; i >= 0; i--) {
    const d = fenceDebris[i]
    d.life -= dt
    if (d.life <= 0) {
      scene.remove(d.mesh)
      fenceDebris.splice(i, 1)
      continue
    }
    d.vy -= (14 / meters) * dt
    d.mesh.position.x += d.vx * dt
    d.mesh.position.y += d.vy * dt
    d.mesh.position.z += d.vz * dt
    d.mesh.rotation.x += d.rx * dt
    d.mesh.rotation.y += d.ry * dt
  }
}
